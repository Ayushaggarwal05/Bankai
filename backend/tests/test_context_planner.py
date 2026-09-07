import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database.base import Base
from app.database.models.project import Project
from app.database.models.file import File
from app.database.models.symbol import Symbol
from app.orchestrator.context_planner import (
    ContextPlanner,
    DEPTH_L0_METADATA,
    DEPTH_L1_STRUCTURE,
    DEPTH_L2_SYMBOL,
    DEPTH_L3_DEEP_TRACE
)


@pytest.fixture
def db_session(tmp_path):
    """Provides an isolated in-memory/temp SQLite database for ContextPlanner testing."""
    db_file = tmp_path / "test_context_planner.db"
    engine = create_engine(f"sqlite:///{db_file}")
    Base.metadata.create_all(engine)
    SessionLocal = sessionmaker(bind=engine)
    session = SessionLocal()

    # Seed mock project, files, and symbols
    project = Project(
        id="proj-123",
        name="TestProject",
        path=str(tmp_path),
        framework="FastAPI",
        database_type="SQLite"
    )
    session.add(project)
    session.commit()

    f1 = File(id="f1", project_id="proj-123", relative_path="backend/app/orchestrator/workflow.py", file_hash="h1", last_modified=12345)
    f2 = File(id="f2", project_id="proj-123", relative_path="backend/app/agents/project_agent.py", file_hash="h2", last_modified=12345)
    f3 = File(id="f3", project_id="proj-123", relative_path="README.md", file_hash="h3", last_modified=12345)
    session.add_all([f1, f2, f3])
    session.commit()


    s1 = Symbol(id="s1", file_id="f1", name="WorkflowEngine", type="class", signature="class WorkflowEngine(db: Session)", line_start=1, line_end=50)
    s2 = Symbol(id="s2", file_id="f1", name="run_explain_workflow", type="function", signature="def run_explain_workflow(self, project_id: str, query: str)", line_start=51, line_end=100)
    s3 = Symbol(id="s3", file_id="f2", name="ProjectAgent", type="class", signature="class ProjectAgent(BaseAgent)", line_start=1, line_end=40)
    s4 = Symbol(id="s4", file_id="f2", name="answer_user_query", type="function", signature="def answer_user_query(self, project_name: str, ...)", line_start=41, line_end=80)
    session.add_all([s1, s2, s3, s4])
    session.commit()


    # Create dummy file contents on disk
    workflow_path = tmp_path / "backend" / "app" / "orchestrator"
    workflow_path.mkdir(parents=True, exist_ok=True)
    (workflow_path / "workflow.py").write_text(
        "class WorkflowEngine:\n    def run_explain_workflow(self, project_id, query):\n        return self.project_agent.answer_user_query(query)\n"
    )
    agent_path = tmp_path / "backend" / "app" / "agents"
    agent_path.mkdir(parents=True, exist_ok=True)
    (agent_path / "project_agent.py").write_text(
        "class ProjectAgent:\n    def answer_user_query(self, query):\n        return 'Answer'\n"
    )
    (tmp_path / "README.md").write_text("# TestProject\nA high-performance test project for ASTA.")

    yield session
    session.close()


def test_plan_casual_query(db_session):
    planner = ContextPlanner(db_session)
    plan = planner.plan(project_id="proj-123", query="Hello ASTA!", mode="casual")
    assert plan.depth == DEPTH_L0_METADATA
    assert plan.char_budget == 0
    assert plan.token_budget == 0


def test_plan_l0_overview_query(db_session):
    planner = ContextPlanner(db_session)
    plan = planner.plan(project_id="proj-123", query="What is this project about?", mode="project_explain", objective="project_pitch")
    assert plan.depth == DEPTH_L0_METADATA
    assert plan.char_budget == 2200


def test_plan_l1_structure_query(db_session):
    planner = ContextPlanner(db_session)
    plan = planner.plan(project_id="proj-123", query="What files and folders exist in backend?", mode="codebase_explore")
    assert plan.depth == DEPTH_L1_STRUCTURE
    assert plan.char_budget == 4200


def test_plan_l2_symbol_query(db_session):
    planner = ContextPlanner(db_session)
    plan = planner.plan(project_id="proj-123", query="Explain how WorkflowEngine works", mode="project_explain")
    assert plan.depth == DEPTH_L2_SYMBOL
    assert "WorkflowEngine" in plan.matched_symbols
    assert plan.char_budget == 8000


def test_plan_l3_trace_query(db_session):
    planner = ContextPlanner(db_session)
    plan = planner.plan(project_id="proj-123", query="Trace flow from run_explain_workflow to answer_user_query", mode="project_explain")
    assert plan.depth == DEPTH_L3_DEEP_TRACE
    assert plan.scope in {"call_chain", "symbol"}
    assert plan.char_budget == 14000


def test_retrieve_context_l0(db_session, tmp_path):
    planner = ContextPlanner(db_session)
    context = planner.retrieve_context("proj-123", str(tmp_path), "What is this project?", mode="project_explain", objective="project_pitch")
    assert "Project Overview File" in context
    assert "A high-performance test project for ASTA" in context
    assert len(context) <= 2200


def test_retrieve_context_l3_with_1hop_expansion(db_session, tmp_path):
    planner = ContextPlanner(db_session)
    context = planner.retrieve_context(
        "proj-123",
        str(tmp_path),
        "Trace step by step flow in run_explain_workflow",
        mode="project_explain",
        objective="concept_explain"
    )
    assert "run_explain_workflow" in context
    # Check that 1-hop callee answer_user_query was also resolved into trace signatures
    assert "answer_user_query" in context
    assert len(context) <= 14000


def test_missing_file_alert(db_session, tmp_path):
    planner = ContextPlanner(db_session)
    context = planner.retrieve_context(
        "proj-123",
        str(tmp_path),
        "Where is non_existent_file.py located?",
        mode="project_explain",
        objective="concept_explain"
    )
    assert "[SEARCH TOOL ALERT]" in context
    assert "non_existent_file.py" in context
