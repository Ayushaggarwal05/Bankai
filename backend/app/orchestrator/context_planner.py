import re
from dataclasses import dataclass, field
from typing import Dict, Any, List, Optional, Set, Tuple
from sqlalchemy.orm import Session

from app.core.logging import logger
from app.database.models.symbol import Symbol
from app.database.models.file import File
from app.database.repositories.file_repository import FileRepository
from app.database.repositories.symbol_repository import SymbolRepository
from app.tools.filesystem.read_file import read_workspace_file_content
from app.tools.project.detect_dependencies import extract_dependencies_categorized


# Tier Definitions
DEPTH_L0_METADATA = "L0_METADATA"       # High-level overview, README, tech stack, root layout (~500 tokens / 2,000 chars)
DEPTH_L1_STRUCTURE = "L1_STRUCTURE"     # Directory trees, route maps, class/func signatures (~1,000 tokens / 4,000 chars)
DEPTH_L2_SYMBOL = "L2_SYMBOL"           # Specific symbol AST definitions, docstrings, targeted file snippets (~2,000 tokens / 8,000 chars)
DEPTH_L3_DEEP_TRACE = "L3_DEEP_TRACE"   # Implementation code + 1-hop AST call chain expansion (~3,500 tokens / 14,000 chars)

# Default character budgets per tier
TIER_CHAR_BUDGETS = {
    DEPTH_L0_METADATA: 2200,
    DEPTH_L1_STRUCTURE: 4200,
    DEPTH_L2_SYMBOL: 8000,
    DEPTH_L3_DEEP_TRACE: 14000
}


@dataclass
class ContextPlan:
    mode: str
    objective: str
    depth: str
    scope: str  # "workspace", "directory", "file", "symbol", "call_chain"
    matched_files: List[str] = field(default_factory=list)
    matched_folders: List[str] = field(default_factory=list)
    matched_symbols: List[str] = field(default_factory=list)
    missing_files: List[str] = field(default_factory=list)
    char_budget: int = 8000
    token_budget: int = 2000


class ContextPlanner:
    """High-performance, zero-latency Context Planner & Budgeter for ASTA.
    
    Determines query intent, scope, depth tier (L0 -> L3), and strict token/character
    budgets before progressively retrieving the minimum reliable context.
    """

    def __init__(self, db: Session):
        self.db = db
        self.file_repo = FileRepository(db)
        self.symbol_repo = SymbolRepository(db)

    def plan(
        self,
        project_id: str,
        query: str,
        mode: str = "project_explain",
        objective: str = "project_pitch",
        all_project_files: Optional[List[File]] = None
    ) -> ContextPlan:
        """Analyzes query in < 2ms using regex and indexed symbols to determine Scope, Depth, and Budget."""
        if all_project_files is None:
            all_project_files = self.file_repo.list_by_project(project_id)

        query_lower = query.lower().strip()
        words_clean = [w.strip("?.,!\"'()[]{}").lower() for w in query.split() if len(w.strip("?.,!\"'()[]{}")) > 1]
        
        # Fast path: Casual chat requires zero code context
        if mode == "casual":
            return ContextPlan(
                mode="casual",
                objective=objective,
                depth=DEPTH_L0_METADATA,
                scope="workspace",
                char_budget=0,
                token_budget=0
            )

        # 1. Identify matched files & folders in project
        existing_filenames: Dict[str, str] = {}
        for f in all_project_files:
            rel = f.relative_path.replace("\\", "/")
            base = rel.split("/")[-1].lower()
            existing_filenames[base] = rel
            if "." in base:
                existing_filenames[base.split(".")[0]] = rel

        matched_files = []
        missing_files = []
        for w in words_clean:
            if w in existing_filenames:
                matched_files.append(existing_filenames[w])
            elif any(w.endswith(ext) for ext in (".py", ".ts", ".js", ".json", ".yaml", ".yml", ".md", ".html")) or w in {"dockerfile", "docker-compose"}:
                # User asked about a specific file that doesn't exist in the project
                if not any(w in f.relative_path.lower() for f in all_project_files):
                    missing_files.append(w)

        # Matched folder detection
        project_folders = set()
        for f in all_project_files:
            parts = f.relative_path.replace("\\", "/").split("/")
            for p in parts[:-1]:
                project_folders.add(p.lower())

        matched_folders = [w for w in words_clean if w in project_folders]

        # 2. Check for symbols in query
        matched_symbols = []
        stop_words = {"how", "is", "the", "file", "working", "does", "what", "can", "you", "tell", "me", "in", "my", "project", "code", "explain", "where", "show", "from", "with", "this", "that"}
        search_terms = [w for w in words_clean if w not in stop_words and len(w) > 2]
        
        for term in search_terms[:5]:
            exact_syms = self.symbol_repo.get_by_exact_name(project_id, term, limit=5)
            if exact_syms:
                matched_symbols.extend([s.name for s in exact_syms])

        # 3. Determine Depth Tier (L0 -> L3) and Scope
        # Keywords signaling deep tracing / call chains / debugging (L3)
        trace_kws = ["trace", "flow", "lifecycle", "call stack", "sequence", "step by step", "how does", "pipeline", "end to end", "why is", "error", "bug", "debug", "caller", "callee"]
        # Keywords signaling exploration / structure / directory layout (L1)
        explore_kws = ["folder", "directory", "directories", "files in", "structure of", "whats in", "what's in", "show me files", "where is", "route", "routes", "endpoints", "tree"]
        # Keywords signaling high-level overview / pitch (L0)
        overview_kws = ["what is this project", "project summary", "introduce", "overview", "pitch", "tech stack", "technologies", "what does this app do", "high level"]

        has_trace_kw = any(re.search(r'\b' + re.escape(kw) + r'\b', query_lower) for kw in trace_kws)
        has_explore_kw = any(re.search(r'\b' + re.escape(kw) + r'\b', query_lower) for kw in explore_kws)
        has_overview_kw = any(re.search(r'\b' + re.escape(kw) + r'\b', query_lower) for kw in overview_kws)

        if has_trace_kw and (matched_symbols or matched_files or "from" in words_clean or "to" in words_clean):
            depth = DEPTH_L3_DEEP_TRACE
            scope = "call_chain" if len(matched_symbols) > 1 or "to" in words_clean else "symbol"
        elif matched_symbols or matched_files:
            depth = DEPTH_L2_SYMBOL
            scope = "symbol" if matched_symbols else "file"
        elif mode == "codebase_explore" or matched_folders or has_explore_kw:
            depth = DEPTH_L1_STRUCTURE
            scope = "directory" if matched_folders else "workspace"
        elif has_overview_kw or objective == "project_pitch":
            depth = DEPTH_L0_METADATA
            scope = "workspace"
        else:
            depth = DEPTH_L2_SYMBOL
            scope = "workspace"


        char_budget = TIER_CHAR_BUDGETS.get(depth, 8000)
        token_budget = char_budget // 4

        return ContextPlan(
            mode=mode,
            objective=objective,
            depth=depth,
            scope=scope,
            matched_files=list(set(matched_files)),
            matched_folders=list(set(matched_folders)),
            matched_symbols=list(set(matched_symbols)),
            missing_files=list(set(missing_files)),
            char_budget=char_budget,
            token_budget=token_budget
        )

    def retrieve_context(
        self,
        project_id: str,
        project_path: str,
        query: str,
        mode: str,
        objective: str
    ) -> str:
        """Bounded, tiered progressive retrieval strictly adhering to the ContextPlan budget."""
        all_project_files = self.file_repo.list_by_project(project_id)
        plan = self.plan(project_id, query, mode=mode, objective=objective, all_project_files=all_project_files)
        
        if plan.depth == DEPTH_L0_METADATA and plan.mode == "casual":
            return ""

        context_parts: List[str] = []
        consumed_chars = 0

        # Helper to safely append context while enforcing character budget
        def try_append(section_header: str, content: str, max_allowed: Optional[int] = None) -> bool:
            nonlocal consumed_chars
            if not content.strip():
                return False
            
            remaining = plan.char_budget - consumed_chars
            if remaining <= 100:
                return False

            allowed_len = min(remaining, max_allowed or remaining)
            truncated_content = content[:allowed_len]
            if len(content) > allowed_len:
                truncated_content += "\n... [truncated to fit context budget]"

            formatted = f"### {section_header}:\n{truncated_content}"
            context_parts.append(formatted)
            consumed_chars += len(formatted)
            return True

        # 1. Missing Files Tool Alert (Preserved Safety Check)
        if plan.missing_files:
            alerts = [f"- [SEARCH TOOL ALERT]: The file/resource matching '{f}' was searched in the workspace but is NOT present on disk." for f in plan.missing_files]
            try_append("TOOL EXECUTION RESULTS", "\n".join(alerts))

        # 2. Extract Tech Stack Dependencies (All Tiers)
        frontend_deps, backend_deps = [], []
        try:
            categorized_deps = extract_dependencies_categorized(project_path)
            frontend_deps = categorized_deps.get("frontend", [])
            backend_deps = categorized_deps.get("backend", [])
        except Exception:
            pass

        frontend_deps_str = ", ".join(frontend_deps) if frontend_deps else "None detected."
        backend_deps_str = ", ".join(backend_deps) if backend_deps else "None detected."
        tech_stack_str = (
            f"- **Frontend Stack Libraries (from package.json)**: {frontend_deps_str}\n"
            f"- **Backend Stack Libraries (from requirements.txt/go.mod/etc)**: {backend_deps_str}"
        )
        try_append("Codebase Tech Stack & Library Segregation", tech_stack_str)

        # 3. Handle Tier Specific Context
        # --- TIER L0: High Level Overview ---
        if plan.depth == DEPTH_L0_METADATA:
            overview_content = self._fetch_readme_or_overview(project_path, all_project_files, max_chars=1200)
            if overview_content:
                try_append("Project Overview File", overview_content)
            
            root_summary = self._build_root_summary(all_project_files)
            if root_summary:
                try_append("Project Root Structure", root_summary)

            return "\n\n".join(context_parts)

        # --- TIER L1: Structural / Exploration ---
        if plan.depth == DEPTH_L1_STRUCTURE:
            if plan.mode == "codebase_explore" or "structure" in query.lower() or "tree" in query.lower():
                project_files_paths = [f.relative_path for f in all_project_files]
                visual_tree = self._build_visual_tree(project_files_paths)
                try_append("Project Directory Structure (Indexed Files)", visual_tree, max_allowed=2000)
            elif plan.matched_folders:
                queried_folders_str = self._build_queried_folders_summary(all_project_files, plan.matched_folders)
                if queried_folders_str:
                    try_append("Queried Folder Contents", queried_folders_str, max_allowed=2000)

            # Pull relevant route / API / class signatures across queried folders
            sym_list = []
            for folder in plan.matched_folders:
                folder_syms = self.symbol_repo.search_by_directory(project_id, folder, limit=15)
                sym_list.extend(folder_syms)

            if not sym_list:
                sym_list = self.symbol_repo.search_in_project(project_id, search_query="", limit=12)

            symbols_str = self._format_symbols(sym_list)
            try_append("Architectural Symbols & Signatures", symbols_str, max_allowed=1500)
            return "\n\n".join(context_parts)

        # --- TIER L2: Specific Symbol / File Explanation ---
        if plan.depth == DEPTH_L2_SYMBOL:
            # High priority target files
            for rel_path in plan.matched_files[:2]:
                try:
                    content = read_workspace_file_content(project_path, rel_path)
                    try_append(f"Targeted File Code Content ({rel_path})", content, max_allowed=3000)
                except Exception as e:
                    logger.warning(f"Failed to read file {rel_path}: {e}")

            # Target AST symbols
            matched_sym_objs = []
            for s_name in plan.matched_symbols:
                syms = self.symbol_repo.get_by_exact_name(project_id, s_name, limit=5)
                matched_sym_objs.extend(syms)

            if not matched_sym_objs:
                # Keyword search fallback
                for w in [w for w in query.split() if len(w) > 2][:3]:
                    syms = self.symbol_repo.search_in_project(project_id, search_query=w, limit=5)
                    matched_sym_objs.extend(syms)

            if matched_sym_objs:
                symbols_str = self._format_symbols(matched_sym_objs[:10])
                try_append("Relevant AST Symbols & Definitions", symbols_str, max_allowed=1800)

            return "\n\n".join(context_parts)

        # --- TIER L3: Deep Trace / Call Chain / Debugging ---
        if plan.depth == DEPTH_L3_DEEP_TRACE:
            # 1. Primary target file contents
            for rel_path in plan.matched_files[:2]:
                try:
                    content = read_workspace_file_content(project_path, rel_path)
                    try_append(f"Primary Execution Source ({rel_path})", content, max_allowed=4000)
                except Exception as e:
                    logger.warning(f"Failed to read trace file {rel_path}: {e}")

            # 2. Targeted Primary Symbols
            primary_symbols: List[Symbol] = []
            for s_name in plan.matched_symbols:
                syms = self.symbol_repo.get_by_exact_name(project_id, s_name, limit=5)
                primary_symbols.extend(syms)

            # 3. 1-Hop AST Call Chain Sufficiency Expansion
            expanded_callees: List[Symbol] = []
            if primary_symbols:
                expanded_callees = self._resolve_1hop_callees(project_id, project_path, primary_symbols, all_project_files)

            all_trace_symbols = primary_symbols + expanded_callees
            if all_trace_symbols:
                symbols_str = self._format_symbols(all_trace_symbols[:15])
                try_append("Trace AST Symbols & Call Chain Signatures", symbols_str, max_allowed=2500)

            # If no primary files were matched directly, find the files enclosing primary symbols
            if not plan.matched_files and primary_symbols:
                for s in primary_symbols[:2]:
                    if s.file and s.file.relative_path:
                        try:
                            content = read_workspace_file_content(project_path, s.file.relative_path)
                            try_append(f"Enclosing File Code Content ({s.file.relative_path})", content, max_allowed=3000)
                        except Exception:
                            pass

            return "\n\n".join(context_parts)

        return "\n\n".join(context_parts)

    def _resolve_1hop_callees(
        self,
        project_id: str,
        project_path: str,
        primary_symbols: List[Symbol],
        all_project_files: List[File]
    ) -> List[Symbol]:
        """Inspects symbol signature and file content to find 1-hop internal called symbols."""
        callee_symbols: List[Symbol] = []
        seen_names = {s.name for s in primary_symbols}

        all_syms_in_project = self.symbol_repo.search_in_project(project_id, search_query="", limit=500)
        project_sym_map = {s.name: s for s in all_syms_in_project}

        for s in primary_symbols:
            if not s.file:
                continue
            try:
                content = read_workspace_file_content(project_path, s.file.relative_path)
                # Look for calls to other project symbols within the file
                for sym_name, sym_obj in project_sym_map.items():
                    if sym_name not in seen_names and len(sym_name) > 3:
                        if f"{sym_name}(" in content or f".{sym_name}(" in content:
                            callee_symbols.append(sym_obj)
                            seen_names.add(sym_name)
                            if len(callee_symbols) >= 5:
                                break
            except Exception:
                pass

        return callee_symbols

    def _fetch_readme_or_overview(self, project_path: str, files: List[File], max_chars: int = 1500) -> str:
        for f in files:
            name_lower = f.relative_path.lower()
            if "readme" in name_lower or "setup.md" in name_lower or "combinedata" in name_lower:
                try:
                    content = read_workspace_file_content(project_path, f.relative_path)
                    return content[:max_chars]
                except Exception:
                    pass
        return ""

    def _build_root_summary(self, files: List[File]) -> str:
        root_folders = set()
        root_files = []
        for f in files:
            parts = f.relative_path.replace("\\", "/").split("/")
            if len(parts) == 1:
                root_files.append(f"📄 {parts[0]}")
            else:
                root_folders.add(f"📂 {parts[0]}/")

        summary_lines = []
        if root_folders:
            summary_lines.append("Root Folders: " + ", ".join(sorted(root_folders)))
        if root_files:
            summary_lines.append("Root Files (Top): " + ", ".join(sorted(root_files)[:5]))
        return "\n".join(summary_lines)

    def _build_queried_folders_summary(self, all_project_files: List[File], matched_folders: List[str]) -> str:
        files_by_parent: Dict[str, Set[str]] = {}
        for f in all_project_files:
            parts = f.relative_path.replace("\\", "/").strip("/").split("/")
            for i in range(len(parts)):
                parent = "/".join(parts[:i])
                child = parts[i]
                if parent not in files_by_parent:
                    files_by_parent[parent] = set()
                if i == len(parts) - 1:
                    files_by_parent[parent].add(f"📄 {child}")
                else:
                    files_by_parent[parent].add(f"📂 {child}/")

        files_by_parent_lower = {k.lower(): v for k, v in files_by_parent.items()}
        output = []

        for folder in matched_folders:
            for parent_key in files_by_parent.keys():
                if parent_key.split("/")[-1].lower() == folder:
                    children = sorted(list(files_by_parent_lower.get(parent_key.lower(), set())))
                    folders = [c for c in children if c.startswith("📂")]
                    files = [c for c in children if c.startswith("📄")]
                    if len(files) > 4:
                        files = files[:4] + [f"... [+{len(files) - 4} more files]"]
                    output.append(
                        f"Folder '{parent_key}/':\n" + "\n".join(folders + files) +
                        "\n[RAG BOUNDARY NOTE: Contents of subfolders marked with 📂 are hidden. Advise user to query that subfolder specifically.]"
                    )
        return "\n\n".join(output)

    def _build_visual_tree(self, files: List[str]) -> str:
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
            dirs, files_list = [], []
            for name, child in sorted(node.items()):
                if not child:
                    files_list.append(name)
                else:
                    dirs.append((name, child))
            
            for idx, (d_name, d_child) in enumerate(dirs):
                is_last_dir = (idx == len(dirs) - 1 and len(files_list) == 0)
                connector = "└── " if is_last_dir else "├── "
                child_prefix = "    " if is_last_dir else "│   "
                output_lines.append(f"{prefix}{connector}{d_name}/")
                output_lines.extend(render_node(d_child, prefix + child_prefix))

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

        return "\n".join(render_node(tree))

    def _format_symbols(self, symbols: List[Symbol]) -> str:
        seen = set()
        unique = []
        for s in symbols:
            if s.id not in seen:
                seen.add(s.id)
                unique.append(s)

        lines = []
        for s in unique:
            rel = s.file.relative_path.replace("\\", "/") if s.file else "unknown"
            sig = s.signature or ""
            lines.append(f"- [{s.type.upper()}] {s.name} (in {rel}): {sig}")
        return "\n".join(lines) if lines else "No matching AST symbols found."
