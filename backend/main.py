from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import RedirectResponse, StreamingResponse
from pydantic import BaseModel
import os
import json
import asyncio
from typing import Optional

from ingestor.repo_loader import load_git_repo, load_local_repo
from retrieval.vector_store import build_vector_store, get_vector_store
from retrieval.hybrid_retriever import HybridRetriever
from chain.rag_chain import build_chain, answer_query
from langchain_google_genai import ChatGoogleGenerativeAI
import logging
from dotenv import load_dotenv

load_dotenv()

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

# Suppress verbose third-party logging
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("huggingface_hub").setLevel(logging.WARNING)
logging.getLogger("urllib3").setLevel(logging.WARNING)


app = FastAPI(title="Codebase Assistant API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

frontend_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "frontend")
app.mount("/static", StaticFiles(directory=frontend_path), name="static")

@app.get("/")
def serve_root():
    return RedirectResponse(url="/static/index.html")

repo_retrievers = {}

class IndexRequest(BaseModel):
    repo_url: Optional[str] = None
    repo_path: Optional[str] = None

class QueryRequest(BaseModel):
    query: str
    repo_id: str

@app.post("/api/index")
async def index_repo(req: IndexRequest):
    if not req.repo_url and not req.repo_path:
        raise HTTPException(status_code=400, detail="Must provide repo_url or repo_path")

    repo_id = req.repo_url or req.repo_path
    repo_id = repo_id.replace("/", "_").replace("\\", "_").replace(":", "_").replace("https___", "").replace(".com", "")
    backend_dir = os.path.dirname(os.path.abspath(__file__))
    workspace_dir = os.path.dirname(backend_dir)
    persist_dir = os.path.join(workspace_dir, "data", "chroma_db", repo_id)
    os.makedirs(persist_dir, exist_ok=True)

    async def event_generator():
        queue = asyncio.Queue()

        async def progress_callback(message: str):
            await queue.put({"status": "progress", "message": message})

        # Start the indexing task in the background
        async def run_indexing():
            try:
                if req.repo_url:
                    await queue.put({"status": "progress", "message": "Cloning Git repository..."})
                    chunks = await load_git_repo(req.repo_url, progress_callback)
                else:
                    await queue.put({"status": "progress", "message": "Loading local repository..."})
                    chunks = await load_local_repo(req.repo_path, progress_callback)

                if not chunks:
                    await queue.put({"status": "error", "message": "No valid chunks found in repository."})
                    return

                await queue.put({"status": "progress", "message": "Building vector store index..."})
                vectorstore = await build_vector_store(chunks, persist_dir, collection_name=repo_id, progress_callback=progress_callback)

                chunks_metadata = [c.metadata for c in chunks]
                chunks_content = [c.content for c in chunks]

                await queue.put({"status": "progress", "message": "Building hybrid retriever index..."})
                retriever = HybridRetriever(vectorstore, chunks_metadata, chunks_content)
                repo_retrievers[repo_id] = retriever

                await queue.put({"status": "success", "repo_id": repo_id, "chunks_indexed": len(chunks)})
            except Exception as e:
                logger.error(f"Error during background indexing: {e}")
                await queue.put({"status": "error", "message": str(e)})

        # Schedule indexing run
        asyncio.create_task(run_indexing())

        while True:
            # Check if there are messages in the queue
            item = await queue.get()
            yield json.dumps(item) + "\n"
            if item.get("status") in ["success", "error"]:
                break

    return StreamingResponse(event_generator(), media_type="application/x-ndjson")

@app.post("/api/query")
async def query_repo(req: QueryRequest):
    if req.repo_id not in repo_retrievers:
        backend_dir = os.path.dirname(os.path.abspath(__file__))
        workspace_dir = os.path.dirname(backend_dir)
        persist_dir = os.path.join(workspace_dir, "data", "chroma_db", req.repo_id)
        if os.path.exists(persist_dir):
            try:
                vectorstore = get_vector_store(persist_dir, collection_name=req.repo_id)
                all_docs = vectorstore.get()
                metadatas = all_docs.get('metadatas', [])
                documents = all_docs.get('documents', [])
                retriever = HybridRetriever(vectorstore, metadatas, documents)
                repo_retrievers[req.repo_id] = retriever
            except Exception as e:
                raise HTTPException(status_code=400, detail=f"Repo {req.repo_id} not indexed properly: {e}")
        else:
            raise HTTPException(status_code=400, detail=f"Repo {req.repo_id} not indexed yet.")

    retriever = repo_retrievers[req.repo_id]
    
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise HTTPException(status_code=500, detail="GEMINI_API_KEY is not set in your environment variables.")
        
    llm = ChatGoogleGenerativeAI(model="gemini-2.5-flash", temperature=0)
    chain = build_chain(llm)
    
    try:
        result = answer_query(req.query, chain, retriever, llm)
        return result
    except Exception as e:
        logger.error(f"Error querying: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/repos")
def list_indexed_repos():
    backend_dir = os.path.dirname(os.path.abspath(__file__))
    workspace_dir = os.path.dirname(backend_dir)
    data_dir = os.path.join(workspace_dir, "data", "chroma_db")
    if not os.path.exists(data_dir):
        return []
    repos = []
    try:
        for entry in os.scandir(data_dir):
            if entry.is_dir():
                repos.append(entry.name)
        return repos
    except Exception as e:
        logger.error(f"Error listing repos: {e}")
        return []

@app.get("/api/repos/{repo_id}/stats")
def get_repo_stats(repo_id: str):
    backend_dir = os.path.dirname(os.path.abspath(__file__))
    workspace_dir = os.path.dirname(backend_dir)
    persist_dir = os.path.join(workspace_dir, "data", "chroma_db", repo_id)
    if not os.path.exists(persist_dir):
        raise HTTPException(status_code=404, detail="Repository not found")
    try:
        vectorstore = get_vector_store(persist_dir, collection_name=repo_id)
        all_docs = vectorstore.get()
        metadatas = all_docs.get('metadatas', [])
        
        # Calculate stats
        total_chunks = len(metadatas)
        files = set()
        extensions = {}
        symbols = 0
        
        for m in metadatas:
            fpath = m.get('file_path', '')
            if fpath:
                files.add(fpath)
                ext = os.path.splitext(fpath)[1].lower()
                if not ext:
                    ext = "unknown"
                extensions[ext] = extensions.get(ext, 0) + 1
            if m.get('symbol_name'):
                symbols += 1
                
        return {
            "total_chunks": total_chunks,
            "total_files": len(files),
            "symbol_count": symbols,
            "file_types": extensions
        }
    except Exception as e:
        logger.error(f"Error getting stats for {repo_id}: {e}")
        raise HTTPException(status_code=500, detail=str(e))
