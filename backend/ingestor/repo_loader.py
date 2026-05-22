import os
import shutil
import tempfile
from pathlib import Path
from typing import List, Callable, Awaitable, Optional
import git
import asyncio
from .ast_chunker import chunk_file, CodeChunk
import logging

logger = logging.getLogger(__name__)

SUPPORTED_EXTENSIONS = {".py": "python", ".js": "javascript", ".ts": "typescript", ".md": "markdown", ".json": "json"}
IGNORE_DIRS = {".git", "node_modules", "__pycache__", ".venv", "dist", "build"}

def _is_supported(ext: str) -> bool:
    return ext in SUPPORTED_EXTENSIONS

async def load_local_repo(repo_path: str, progress_callback: Optional[Callable[[str], Awaitable[None]]] = None) -> List[CodeChunk]:
    all_chunks = []
    
    if progress_callback:
        await progress_callback(f"Scanning directory {repo_path}...")
        
    for root, dirs, files in os.walk(repo_path):
        dirs[:] = [d for d in dirs if d not in IGNORE_DIRS]
        for fname in files:
            ext = Path(fname).suffix
            if not _is_supported(ext):
                continue
            
            fpath = os.path.join(root, fname)
            rel = os.path.relpath(fpath, repo_path)
            lang = SUPPORTED_EXTENSIONS[ext]
            
            if progress_callback:
                await progress_callback(f"Chunking: {rel}")
                await asyncio.sleep(0) # yield control
            try:
                with open(fpath, encoding="utf-8", errors="ignore") as f:
                    src = f.read()
                chunks = chunk_file(rel, src, lang)
                all_chunks.extend(chunks)
            except Exception as e:
                logger.error(f"Skipping {rel}: {e}")
                
    if progress_callback:
        await progress_callback(f"Total chunks extracted: {len(all_chunks)}")
    logger.info(f"Total chunks from {repo_path}: {len(all_chunks)}")
    return all_chunks

async def load_git_repo(repo_url: str, progress_callback: Optional[Callable[[str], Awaitable[None]]] = None) -> List[CodeChunk]:
    temp_dir = tempfile.mkdtemp()
    try:
        if progress_callback:
            await progress_callback(f"Cloning repository {repo_url}...")
        logger.info(f"Cloning {repo_url} into {temp_dir}")
        
        await asyncio.to_thread(git.Repo.clone_from, repo_url, temp_dir)
        
        if progress_callback:
            await progress_callback("Clone complete. Processing files...")
            
        return await load_local_repo(temp_dir, progress_callback)
    except Exception as e:
        logger.error(f"Failed to clone repo {repo_url}: {e}")
        return []
    finally:
        shutil.rmtree(temp_dir, ignore_errors=True)
