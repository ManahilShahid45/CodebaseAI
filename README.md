# 🧠 CodebaseAI — Symbol-Aware RAG Codebase Assistant

![Python](https://img.shields.io/badge/Python-3.10%2B-blue)
![FastAPI](https://img.shields.io/badge/FastAPI-0.100%2B-009688)
![ChromaDB](https://img.shields.io/badge/VectorDB-Chroma-orange)
![React](https://img.shields.io/badge/React-18.x-61DAFB)
![TreeSitter](https://img.shields.io/badge/AST%20Parser-Tree--Sitter-yellowgreen)
![Gemini](https://img.shields.io/badge/LLM-Google%20Gemini-violet)
![Status](https://img.shields.io/badge/Status-Development%20Ready-blueviolet)

## 📖 Project Overview

**CodebaseAI** is a developer tool that lets you index, search, and chat with local or Git repositories in real-time. It solves the limitation of LLMs with limited context windows by using a symbol-aware Retrieval-Augmented Generation (RAG) system. 

By analyzing codebases down to individual classes, functions, and methods using Tree-Sitter AST parsing, the tool indexes your code into a persistent Chroma vector database. When you query the model, it runs a hybrid search—combining semantic similarity search with BM25 keyword matching via Reciprocal Rank Fusion (RRF)—to source the most relevant sections of your codebase. The result is returned with precise source-code references that you can inspect in a side-by-side split screen interface.

---

## 🎯 Key Features

### 🌳 **Symbol-Aware AST Chunking**
- **Tree-Sitter Parsing**: Parses Python and JavaScript/TypeScript files into Abstract Syntax Trees (AST) to isolate function boundaries, class definitions, and method scopes.
- **Context Preservation**: Extracts symbol names and Docstrings/comments to enrich chunks, resulting in better semantic matching.
- **Smart Fallback**: Uses standard recursive character splitting for markdown, JSON, and other unsupported file formats.

### 🔍 **Hybrid Retrieval Engine**
- **Semantic Search**: Generates vector representations of code blocks using local `SentenceTransformers` (`all-MiniLM-L6-v2`).
- **Keyword Relevance**: Evaluates exact text matching on symbol names and contents via the BM25 Okapi algorithm.
- **Reciprocal Rank Fusion (RRF)**: Re-ranks and merges search results from both retrievers to prioritize highly relevant code segments.

### 📂 **Git & Local Workspace Support**
- **Local Folders**: Point the indexer to a local directory path on your system.
- **Git Cloning**: Automatically clones public GitHub repositories into a secure temporary space, indexes the codebase, and deletes the temporary files.
- **File Composition**: Generates real-time codebase composition analytics detailing AST chunks, file extensions, and total symbols.

### 💻 **Premium Developer Dashboard**
- **Glassmorphism Theme**: Sleek, glass-like styling with neon indicators, gradients, and custom dark mode layout.
- **Split-Screen Code Viewer**: Clicking on citations dynamically loads the file inside a code drawer, featuring exact line numbers.
- **Session Restoration**: Restores your active indexing session and analytics from `localStorage` upon page refresh.

---

## 🛠️ Technologies Used

### **Backend**
- **Python 3.10+**
- **FastAPI**: Asynchronous API endpoints with streaming event responses (SSE).
- **LangChain & LangChain-Chroma**: For orchestration and database integration.
- **ChromaDB**: Core vector database.
- **Tree-Sitter**: Parser to map files into abstract syntax trees.
- **Sentence-Transformers**: Generates 384-dimensional dense vectors locally.
- **Rank-BM25**: Lexical text retrieval.
- **Google GenAI / LangChain Google GenAI**: Powered by `gemini-2.5-flash` or `gemini-3.5` models.

### **Frontend**
- **React (UMD)**: Component-based UI logic.
- **Vanilla CSS (Glassmorphism)**: Custom visual theme.
- **Marked.js**: Renders response markdown safely.
- **FontAwesome**: High-quality developer icons.

---

## 🚀 Quick Start

### Prerequisites
- Python 3.10+
- A Google Gemini API Key (obtained from Google AI Studio)

### Local Setup

1. **Clone the Repository**
   ```bash
   git clone https://github.com/yourusername/codebase-assistant.git
   cd codebase-assistant
   ```

2. **Configure Environment Variables**
   Create a `.env` file inside the `backend` folder:
   ```env
   GEMINI_API_KEY=your_gemini_api_key_here
   ```

3. **Install Dependencies**
   It is highly recommended to run this inside a virtual environment:
   ```bash
   cd backend
   python -m venv .venv
   .venv\Scripts\activate  # On macOS/Linux: source .venv/bin/activate
   pip install -r requirements.txt
   ```

4. **Start the API Server**
   Run the FastAPI server using uvicorn:
   ```bash
   .venv\Scripts\uvicorn main:app
   ```
   *(To reload the server on code changes without watching library files, run: `.venv\Scripts\uvicorn main:app --reload --reload-exclude "**/.venv/**"`)*

5. **Open the Frontend**
   Open your browser and navigate to:
   ```url
   http://127.0.0.1:8000/static/index.html
   ```

---

## 🗂️ Project Structure

```
codebase-assistant/
├── backend/
│   ├── chain/
│   │   └── rag_chain.py         # Prompt configurations and LLM invocation
│   ├── ingestor/
│   │   ├── ast_chunker.py       # Tree-Sitter AST chunking logic
│   │   └── repo_loader.py       # Handles local directory and Git loading
│   ├── retrieval/
│   │   ├── hybrid_retriever.py  # BM25 + Chroma + RRF scoring
│   │   ├── query_rewriter.py    # Generates optimized search queries via Gemini
│   │   └── vector_store.py      # Chroma connection and cached embeddings
│   ├── requirements.txt         # Python package dependencies
│   ├── main.py                  # API routes and StaticFiles serving
│   └── .env                     # Local API keys (ignored by git)
├── data/
│   └── chroma_db/               # Persistent storage for vector databases
├── frontend/
│   ├── app.jsx                  # React UI components and state
│   ├── index.css                # Custom glassmorphic styling
│   └── index.html               # Main page entry point
├── .gitignore                   # Project git exclusion rules
└── README.md                    # Project documentation
```

---

## 🔬 Technical Implementation Details

### AST-Based Parsing Traversal
The ingestor checks the suffix of the file. If it matches `.py` or `.js`/`.ts`, the code is parsed via a parser loaded with the respective `tree-sitter` language binaries. The system traverses the syntax tree using a depth-first search visitor:
- For Python: Targets nodes matching `function_definition` and `class_definition`.
- For JavaScript: Targets `function_declaration`, `arrow_function`, `method_definition`, and `class_declaration`.
- When a target type is hit, it extracts the start and end row index to slice the file, captures the symbol name node, and (in Python) scrapes the child body node to extract the docstring.

### Hybrid RRF Re-ranking
Because semantic similarity search can miss exact code names (like `get_user_by_uuid`) and BM25 can fail to capture high-level conceptual questions (like "how does authentication work?"), the retrieval engine queries both retrievers. The results are merged using Reciprocal Rank Fusion:

$$RRF(d) = \sum_{m \in M} \frac{1}{60 + r_m(d)}$$

Where $M$ represents the retrievers (Chroma similarity search and BM25 Okapi) and $r_m(d)$ is the rank index (1-based) of the document $d$ in retriever $m$. The top $k$ items with the highest score are selected.

---

## 🤝 Contributing

1. Fork the repository
2. Create your branch: `git checkout -b feature/cool-new-feature`
3. Commit your changes: `git commit -m 'Add some feature'`
4. Push to the branch: `git push origin feature/cool-new-feature`
5. Submit a Pull Request

## 📄 License

This project is licensed under the MIT License - see the LICENSE file for details.
