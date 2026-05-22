from rank_bm25 import BM25Okapi
import numpy as np
from typing import List, Dict, Any
from langchain_core.documents import Document

class HybridRetriever:
    def __init__(self, vectorstore, chunks_metadata: List[Dict[str, Any]], chunks_content: List[str], k: int = 15):
        self.vectorstore = vectorstore
        self.chunks_metadata = chunks_metadata
        self.chunks_content = chunks_content
        self.k = k
        
        # Build BM25 index over symbol names + content
        corpus = []
        for meta, content in zip(chunks_metadata, chunks_content):
            text = (meta.get("symbol_name", "") + " " + content).lower().split()
            corpus.append(text)
            
        if corpus:
            self.bm25 = BM25Okapi(corpus)
        else:
            self.bm25 = None

    def retrieve(self, query: str, file_filter: str = None) -> List[Document]:
        # 1. Vector search
        search_kwargs = {"k": self.k * 2}
        if file_filter:
            search_kwargs["filter"] = {"file_path": {"$contains": file_filter}}

        vec_docs = self.vectorstore.similarity_search(query, **search_kwargs)
        
        if not self.bm25:
            return vec_docs[:self.k]
            
        # 2. BM25 search
        scores = self.bm25.get_scores(query.lower().split())
        top_bm25_idx = np.argsort(scores)[::-1][:self.k * 2]

        # 3. Reciprocal Rank Fusion
        rrf_scores = {}
        
        for rank, doc in enumerate(vec_docs):
            key = f"{doc.metadata.get('file_path')}:{doc.metadata.get('start_line')}"
            rrf_scores[key] = rrf_scores.get(key, 0) + 1 / (rank + 60)

        bm25_docs = []
        for rank, idx in enumerate(top_bm25_idx):
            meta = self.chunks_metadata[idx]
            content = self.chunks_content[idx]
            key = f"{meta.get('file_path')}:{meta.get('start_line')}"
            rrf_scores[key] = rrf_scores.get(key, 0) + 1 / (rank + 60)
            bm25_docs.append(Document(page_content=content, metadata=meta))

        all_docs = {f"{d.metadata.get('file_path')}:{d.metadata.get('start_line')}": d for d in vec_docs + bm25_docs}
        
        sorted_keys = sorted(rrf_scores, key=rrf_scores.get, reverse=True)[:self.k]
        results = [all_docs[key] for key in sorted_keys if key in all_docs]
        
        return results
