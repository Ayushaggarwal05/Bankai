import json
import uuid
from typing import Dict, Any, List, Optional
from sqlalchemy.orm import Session
from app.core.logging import logger
from app.core.exceptions import PEISException, ProjectNotFoundException
from app.database.repositories.project_repository import ProjectRepository
from app.database.repositories.file_repository import FileRepository
from app.database.repositories.symbol_repository import SymbolRepository
from app.agents.project_agent import ProjectAgent
from app.agents.interview_agent import InterviewAgent
from app.agents.memory_agent import MemoryAgent
from app.orchestrator.context_planner import ContextPlanner
from app.tools.filesystem.read_file import read_workspace_file_content
from app.tools.project.detect_dependencies import extract_dependencies, extract_dependencies_categorized
from app.utils.helpers import get_utc_now

class WorkflowEngine:
    """Core workflow engine executing multi-agent steps for chat, mock interview, and codebase comparison."""
    def __init__(self, db: Session):
        self.db = db
        self.project_repo = ProjectRepository(db)
        self.file_repo = FileRepository(db)
        self.symbol_repo = SymbolRepository(db)
        
        # Instantiate Agents & Context Planner
        self.project_agent = ProjectAgent()
        self.interview_agent = InterviewAgent()
        self.memory_agent = MemoryAgent(db)
        self.context_planner = ContextPlanner(db)


    def _classify_intent(self, query: str, project_folders: Optional[List[str]] = None) -> Dict[str, str]:
        """Classifies the user query intent (mode) and the learning objective."""
        query_lower = query.lower().strip("?.,!\"' ")
        
        # 1. Fast heuristic checks for common greetings
        greetings = {"hi", "hello", "hey", "greetings", "good morning", "good afternoon", "good evening", "sup", "hi asta", "yo", "wave" , "tell me abt urself" , "about yourself", "introduce yourself", "who are you", "how are you"}
        if query_lower in greetings or any(query_lower.startswith(g) for g in ["who are you", "how are you", "introduce yourself"]):
            return {"mode": "casual", "objective": "concept_explain"}

        # Heuristics-First keyword pass
        explore_kws = {"folder", "directory", "directories", "files in", "structure of", "whats in", "what's in", "show me files", "where is", "how to find", "find file", "find class", "find route", "locate"}
        specific_dirs = {"backend", "frontend", "app", "src", "docs", "prompts", "tests", "components", "pages", "services"}
        if project_folders:
            specific_dirs = specific_dirs | {f.lower() for f in project_folders}
            
        if any(kw in query_lower for kw in explore_kws):
            if any(d in query_lower for d in specific_dirs) and "structure" not in query_lower and "tree" not in query_lower:
                return {"mode": "project_explain", "objective": "project_pitch"}
            return {"mode": "codebase_explore", "objective": "project_pitch"}

        # Architecture discussion
        arch_kws = {"why react", "why django","why nodejs", "why vite", "why tailwind", "why sqlite", "why fastapi", "trade-off", "tradeoff", "scalability", "alternatives", "design critique", "scale"}
        if any(kw in query_lower for kw in arch_kws):
            return {"mode": "architecture_discuss", "objective": "design_critique"}

        # Conceptual general technical
        tech_kws = {"what is jwt", "what is oauth","what is rest api", "what is socket io", "what is clean architecture", "concept of", "definition of", "explain docker"}
        if any(kw in query_lower for kw in tech_kws):
            return {"mode": "general_technical", "objective": "concept_explain"}

        # Learning guidance
        guidance_kws = {"study plan", "learning path", "how to prepare", "prepare for", "career advice", "guide me", "mock interview"}
        if any(kw in query_lower for kw in guidance_kws):
            return {"mode": "learning_guidance", "objective": "concept_explain"}

        # Explicit project explanation
        explain_kws = {"explain how", "route logic", "database schema", "model design", "login flow", "auth logic"}
        if any(kw in query_lower for kw in explain_kws):
            return {"mode": "project_explain", "objective": "project_pitch"}
            
        # 2. Direct ModelRouter classification fallback
        from app.orchestrator.model_router import ModelRouter
        router = ModelRouter()
        prompt = (
            f"Analyze the following user query: '{query}'.\n"
            f"Classify the user intent and learning objective into exactly one category for each:\n\n"
            f"MODE CATEGORIES:\n"
            f"- \"casual\": Greetings, social talk, introductions, general banter.\n"
            f"- \"project_explain\": Explaining codebase concepts, files, structures, modules, auth logic, or databases.\n"
            f"- \"architecture_discuss\": Systems design critique, framework choice rationale, scaling limits, design trade-offs.\n"
            f"- \"general_technical\": Conceptual questions NOT specific to the current codebase (e.g. 'What is JWT', 'What is REST').\n"
            f"- \"codebase_explore\": Navigating, finding file locations, pathways, or relationships between symbols.\n"
            f"- \"learning_guidance\": Study plans, career tips, general study/preparation guidance.\n\n"
            f"OBJECTIVE CATEGORIES:\n"
            f"- \"concept_explain\": User wants to learn the general concept or definition of a technical topic.\n"
            f"- \"project_pitch\": User wants to know how to explain their project's codebase implementation in an interview setting.\n"
            f"- \"design_critique\": User wants to critique design choices, analyze scaling/locking limitations, database connection pooling, or trade-offs.\n"
            f"- \"vocab_coaching\": User wants to coach articulation, improve technical phrasing, learn vocabulary signaling, or find out what an interviewer expects to hear.\n\n"
            f"Respond strictly in JSON format matching this schema:\n"
            f"{{\n"
            f"  \"mode\": \"casual\" | \"project_explain\" | \"architecture_discuss\" | \"general_technical\" | \"codebase_explore\" | \"learning_guidance\",\n"
            f"  \"objective\": \"concept_explain\" | \"project_pitch\" | \"design_critique\" | \"vocab_coaching\"\n"
            f"}}"
        )
        try:
            raw_res = router.generate(prompt=prompt, system_prompt="You are a query classification helper.", json_format=True)
            clean_res = raw_res.strip()
            if clean_res.startswith("```json"):
                clean_res = clean_res[7:]
            if clean_res.endswith("```"):
                clean_res = clean_res[:-3]
            res = json.loads(clean_res.strip())
            mode = res.get("mode", "project_explain")
            objective = res.get("objective", "project_pitch")
            if mode in {"casual", "project_explain", "architecture_discuss", "general_technical", "codebase_explore", "learning_guidance"} and \
               objective in {"concept_explain", "project_pitch", "design_critique", "vocab_coaching"}:
                return {"mode": mode, "objective": objective}
        except Exception:
            pass
            
        # 3. Fallback
        return {"mode": "project_explain", "objective": "project_pitch"}

    def _build_visual_tree(self, files: List[str]) -> str:
        """Generates a clean, recursive visual directory tree of the workspace."""
        tree = {}
        for path in files:
            parts = path.replace("\\", "/").split("/")
            current = tree
            for part in parts:
                if part not in current:
                    current[part] = {}
                current = current[part]

        def render_node(node, prefix="") -> List[str]:
            output_lines = []
            dirs = []
            files_list = []
            for name, child in sorted(node.items()):
                if not child:
                    files_list.append(name)
                else:
                    dirs.append((name, child))
            
            # Always render directories first to show folders clearly
            for idx, (d_name, d_child) in enumerate(dirs):
                is_last_dir = (idx == len(dirs) - 1 and len(files_list) == 0)
                connector = "└── " if is_last_dir else "├── "
                child_prefix = "    " if is_last_dir else "│   "
                output_lines.append(f"{prefix}{connector}{d_name}/")
                output_lines.extend(render_node(d_child, prefix + child_prefix))

            # Render files up to a limit (max 4 files) to prevent long trees
            file_limit = 4
            visible_files = files_list[:file_limit]
            remaining_files = len(files_list) - file_limit

            for idx, f_name in enumerate(visible_files):
                is_last_file = (idx == len(visible_files) - 1 and remaining_files <= 0)
                connector = "└── " if is_last_file else "├── "
                output_lines.append(f"{prefix}{connector}{f_name}")

            if remaining_files > 0:
                output_lines.append(f"{prefix}└── ... (and {remaining_files} more files)")

            return output_lines

    def _retrieve_relevant_code_context(self, project_id: str, project_path: str, query: str, mode: str, objective: str = "project_pitch") -> str:
        """Dynamically retrieves relevant symbols, file contents, and call chains via ContextPlanner."""
        return self.context_planner.retrieve_context(project_id, project_path, query, mode, objective)


    def _format_conversation_history(self, history: Optional[List[Dict[str, str]]]) -> str:
        """Converts incoming frontend message list history to text context for prompt injection."""
        if not history:
            return "No previous messages."
            
        formatted_lines = []
        for msg in history:
            role = msg.get("role", "user").upper()
            content = msg.get("content", "").strip()
            
            # Skip empty or initial greeting templates
            if not content or "Hello! I am ASTA" in content or "Hello! I am PEIS" in content:
                continue
            formatted_lines.append(f"{role}: {content}")
            
        if not formatted_lines:
            return "No previous messages."
            
        return "\n".join(formatted_lines[-6:])

    def run_explain_workflow(self, project_id: str, query: str, history: Optional[List[Dict[str, str]]] = None) -> str:
        """Executes explanation workflow: Retrieval -> History Context -> Project Agent -> Memory Record."""
        logger.info(f"[WorkflowEngine] Starting Project Explanation Workflow for project: {project_id}")
        project = self.project_repo.get_by_id(project_id)
        if not project:
            raise ProjectNotFoundException(project_id)

        # 0. Fetch recent chat history context
        if history is not None:
            history_context = self._format_conversation_history(history)
        else:
            history_context = self.memory_agent.get_conversation_context(project_id, limit=6)

        # Extract all folder and subfolder names dynamically from SQLite project files
        all_project_files = self.file_repo.list_by_project(project_id)
        project_folders = []
        for f in all_project_files:
            parts = f.relative_path.replace("\\", "/").split("/")
            for p in parts[:-1]:
                project_folders.append(p)
        project_folders = list(set(project_folders))

        # 1. Check query intent mode and learning objective
        intent_data = self._classify_intent(query, project_folders=project_folders)
        mode = intent_data["mode"]
        objective = intent_data["objective"]
        is_casual = (mode == "casual")

        # 2. Retrieval Layer (Bypassed if casual)
        if is_casual:
            symbols_context = ""
        else:
            symbols_context = self._retrieve_relevant_code_context(project_id, project.path, query, mode, objective)

        # Determine framework and database strings, filtering out "Unknown" and "None" strings
        fw_str = project.framework if (project.framework and project.framework not in {"Unknown", "None"}) else "General Workspace (No specific framework detected)"
        db_str = project.database_type if (project.database_type and project.database_type != "None") else "None (No database detected)"

        # 3. Project Intelligence Agent Layer
        response = self.project_agent.answer_user_query(
            project_name=project.name,
            framework=fw_str,
            database_type=db_str,
            symbols_context=symbols_context,
            user_query=query,
            chat_history=history_context,
            is_casual=is_casual,
            mode=mode,
            objective=objective
        )

        if mode == "codebase_explore":
            files_tree_str = self._build_visual_tree([f.relative_path for f in all_project_files])
            tree_prefix = (
                f"### 📂 Project Directory Structure:\n"
                f"```plaintext\n"
                f"{files_tree_str}\n"
                f"```\n\n"
                f"──────────══════════──────────\n\n"
            )
            response = tree_prefix + response

        # 4. Generate codebase-specific follow-up learning path questions (All technical modes)
        if not is_casual:
            context_data = {
                "project_name": project.name,
                "framework": fw_str,
                "database_type": db_str,
                "symbols": symbols_context
            }
            try:
                followups = self.interview_agent.generate_chat_followup_questions(context_data, response)
                response += f"\n\n{followups}"
            except Exception as e:
                logger.error(f"Failed to generate followups: {str(e)}")

        # Record to memory upon completion if technical or casual query
        if self.memory_agent.is_important_technical_query(query) or is_casual:
            self.memory_agent.record_chat_message(project_id, "user", query)
            self.memory_agent.record_chat_message(project_id, "assistant", response)

        return response

    def run_explain_stream_workflow(self, project_id: str, query: str, history: Optional[List[Dict[str, str]]] = None):
        """Streams project explanation tokens and records final output into SQLite chat memory."""
        logger.info(f"[WorkflowEngine] Starting Project Explanation Streaming Workflow for project: {project_id}")
        project = self.project_repo.get_by_id(project_id)
        if not project:
            raise ProjectNotFoundException(project_id)

        # 0. Fetch recent chat history context
        if history is not None:
            history_context = self._format_conversation_history(history)
        else:
            history_context = self.memory_agent.get_conversation_context(project_id, limit=6)

        # Extract all folder and subfolder names dynamically from SQLite project files
        all_project_files = self.file_repo.list_by_project(project_id)
        project_folders = []
        for f in all_project_files:
            parts = f.relative_path.replace("\\", "/").split("/")
            for p in parts[:-1]:
                project_folders.append(p)
        project_folders = list(set(project_folders))

        # 1. Check query intent mode and learning objective
        intent_data = self._classify_intent(query, project_folders=project_folders)
        mode = intent_data["mode"]
        objective = intent_data["objective"]
        is_casual = (mode == "casual")

        # 2. Retrieval Layer (Bypassed if casual)
        if is_casual:
            symbols_context = ""
        else:
            symbols_context = self._retrieve_relevant_code_context(project_id, project.path, query, mode, objective)

        # Determine framework and database strings, filtering out "Unknown" and "None" strings
        fw_str = project.framework if (project.framework and project.framework not in {"Unknown", "None"}) else "General Workspace (No specific framework detected)"
        db_str = project.database_type if (project.database_type and project.database_type != "None") else "None (No database detected)"

        # 3. Project Intelligence Agent Layer
        full_response_chunks = []

        if mode == "codebase_explore":
            files_tree_str = self._build_visual_tree([f.relative_path for f in all_project_files])
            tree_prefix = (
                f"### 📂 Project Directory Structure:\n"
                f"```plaintext\n"
                f"{files_tree_str}\n"
                f"```\n\n"
                f"──────────══════════──────────\n\n"
            )
            full_response_chunks.append(tree_prefix)
            yield tree_prefix
        for token in self.project_agent.answer_user_query_stream(
            project_name=project.name,
            framework=fw_str,
            database_type=db_str,
            symbols_context=symbols_context,
            user_query=query,
            chat_history=history_context,
            is_casual=is_casual,
            mode=mode,
            objective=objective
        ):
            full_response_chunks.append(token)
            yield token

        complete_explanation = "".join(full_response_chunks)

        # 4. Generate codebase-specific follow-up learning path questions (All technical modes)
        if not is_casual:
            yield "[EXPLAIN_DONE]"
            context_data = {
                "project_name": project.name,
                "framework": fw_str,
                "database_type": db_str,
                "symbols": symbols_context
            }
            try:
                followups = self.interview_agent.generate_chat_followup_questions(context_data, complete_explanation)
                yield "\n\n"
                # Stream the follow-up questions chunk by chunk
                chunk_size = 15
                for i in range(0, len(followups), chunk_size):
                    yield followups[i:i+chunk_size]
                complete_explanation += f"\n\n{followups}"
            except Exception as e:
                logger.error(f"Failed to generate followups: {str(e)}")

        # Record to memory upon completion if technical or casual query
        if self.memory_agent.is_important_technical_query(query) or is_casual:
            self.memory_agent.record_chat_message(project_id, "user", query)
            self.memory_agent.record_chat_message(project_id, "assistant", complete_explanation)

    def run_compare_workflow(self, project_id_a: str, project_id_b: str) -> str:
        """Executes project comparison workflow: Planner -> Retrieval -> Project Intel -> Response."""
        logger.info(f"[WorkflowEngine] Starting Project Comparison Workflow...")
        project_a = self.project_repo.get_by_id(project_id_a)
        project_b = self.project_repo.get_by_id(project_id_b)
        
        if not project_a or not project_b:
            raise PEISException("One of the project IDs for comparison was not found.", status_code=404)

        profile_a = {
            "name": project_a.name,
            "framework": project_a.framework or "Unknown",
            "database": project_a.database_type or "SQLite"
        }
        profile_b = {
            "name": project_b.name,
            "framework": project_b.framework or "Unknown",
            "database": project_b.database_type or "SQLite"
        }

        # Project Agent compares systems
        comparison_res = self.project_agent.compare_projects(profile_a, profile_b)
        return comparison_res
