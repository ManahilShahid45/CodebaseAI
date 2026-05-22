from typing import List, Callable, Awaitable, Optional
import asyncio
from langchain_huggingface import HuggingFaceEmbeddings
from langchain_chroma import Chroma
from ingestor.ast_chunker import CodeChunk
import logging
import os

logger = logging.getLogger(__name__)

# Global cache for embeddings to avoid re-loading the model on every function call
_embeddings = None

def get_embeddings() -> HuggingFaceEmbeddings:
    global _embeddings
    if _embeddings is None:
        logger.info("Initializing HuggingFaceEmbeddings (all-MiniLM-L6-v2)...")
        _embeddings = HuggingFaceEmbeddings(model_name="all-MiniLM-L6-v2")
    return _embeddings

async def build_vector_store(chunks: List[CodeChunk], persist_dir: str, collection_name: str = "codebase", progress_callback: Optional[Callable[[str], Awaitable[None]]] = None) -> Chroma:
    embeddings = get_embeddings()

    texts = []
    metadatas = []

    for chunk in chunks:
        m = chunk.metadata
        # Enrich text: name + docstring + body -> better semantic match
        enriched = f"# {m['symbol_name']}\n"
        if m.get("docstring"):
            enriched += f'"""{m["docstring"]}"""\n'
        enriched += chunk.content

        texts.append(enriched)
        metadatas.append(m)

    logger.info(f"Storing {len(texts)} chunks in ChromaDB at {persist_dir}")
    
    # Check if DB exists, if so, load it and add to it, else create new
    vectorstore = Chroma(
        collection_name=collection_name,
        embedding_function=embeddings,
        persist_directory=persist_dir
    )
    
    # We add texts in batches to avoid overwhelming the DB
    batch_size = 100
    for i in range(0, len(texts), batch_size):
        batch_texts = texts[i:i+batch_size]
        batch_metadatas = metadatas[i:i+batch_size]
        await asyncio.to_thread(vectorstore.add_texts, texts=batch_texts, metadatas=batch_metadatas)
        if progress_callback:
            await progress_callback(f"Indexed {min(i + batch_size, len(texts))}/{len(texts)} chunks")
    return vectorstore

def get_vector_store(persist_dir: str, collection_name: str = "codebase") -> Chroma:
    embeddings = get_embeddings()
    return Chroma(
        collection_name=collection_name,
        embedding_function=embeddings,
        persist_directory=persist_dir
    )

