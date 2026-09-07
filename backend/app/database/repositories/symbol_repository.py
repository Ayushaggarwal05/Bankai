from typing import List
from sqlalchemy.orm import Session
from app.database.repositories.base_repository import SQLiteRepository
from app.database.models.symbol import Symbol
from app.database.models.file import File

class SymbolRepository(SQLiteRepository[Symbol]):
    def __init__(self, db: Session):
        super().__init__(db, Symbol)

    def list_by_file(self, file_id: str) -> List[Symbol]:
        """Lists all AST symbols extracted from a file."""
        return self.db.query(self.model).filter(self.model.file_id == file_id).all()

    def search_in_project(self, project_id: str, search_query: str, limit: int = 20) -> List[Symbol]:
        """Searches for symbols matching a keyword name, signature, or file path within a project."""
        query_str = search_query.strip()
        if not query_str:
            return self.db.query(self.model).join(File, self.model.file_id == File.id).filter(File.project_id == project_id).limit(limit).all()
            
        return self.db.query(self.model).join(File, self.model.file_id == File.id).filter(
            File.project_id == project_id,
            (self.model.name.ilike(f"%{query_str}%")) | 
            (self.model.signature.ilike(f"%{query_str}%")) |
            (File.relative_path.ilike(f"%{query_str}%"))
        ).limit(limit).all()

    def get_by_exact_name(self, project_id: str, name: str, limit: int = 10) -> List[Symbol]:
        """Retrieves symbols matching exact name (case-insensitive) within a project workspace."""
        clean_name = name.strip()
        if not clean_name:
            return []
        return self.db.query(self.model).join(File, self.model.file_id == File.id).filter(
            File.project_id == project_id,
            self.model.name.ilike(clean_name)
        ).limit(limit).all()

    def get_by_file_path(self, project_id: str, relative_path: str) -> List[Symbol]:
        """Retrieves all symbols defined inside a specific file path."""
        norm_path = relative_path.replace("\\", "/").strip("/")
        return self.db.query(self.model).join(File, self.model.file_id == File.id).filter(
            File.project_id == project_id,
            File.relative_path == norm_path
        ).all()

    def search_by_directory(self, project_id: str, dir_path: str, limit: int = 30) -> List[Symbol]:
        """Retrieves symbols belonging to files under a specific directory prefix."""
        norm_dir = dir_path.replace("\\", "/").strip("/")
        if not norm_dir:
            return self.search_in_project(project_id, "", limit=limit)
        return self.db.query(self.model).join(File, self.model.file_id == File.id).filter(
            File.project_id == project_id,
            File.relative_path.like(f"{norm_dir}/%")
        ).limit(limit).all()


