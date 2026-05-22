from langchain_openai import ChatOpenAI
from langchain_core.prompts import ChatPromptTemplate
from retrieval.query_rewriter import rewrite_query

SYSTEM_PROMPT = """You are a highly capable codebase assistant. Answer questions about the
repository using the code and documentation chunks provided as context.

Rules:
- Cite every claim with [FILE:line_start] notation.
- If asked where something is defined, give the exact file and line number.
- If asked to explain code, quote the relevant lines then explain.
- If the context is insufficient, say "I cannot find this in the indexed files."
- Never invent function names, logic, or behaviours not shown in the context.
- For high-level or overview questions (e.g., "what does this project do?", "explain the architecture", "list modules"), synthesize a comprehensive, structured response. If a README, package.json, or other configuration files are in the context, prioritize details from them. List key modules, folders, main features, and dependencies in a neat, professional markdown format (using tables or lists as appropriate).
- Avoid generic descriptions: focus heavily on specific technologies, functions, classes, and logic present in the provided context.
"""

def format_docs(docs: list) -> str:
    parts = []
    for i, doc in enumerate(docs):
        m = doc.metadata
        parts.append(
            f"[{i+1}] {m.get('file_path')} lines {m.get('start_line')}-{m.get('end_line')}\n"
            f"```{m.get('language', 'text')}\n{doc.page_content}\n```"
        )
    return "\n\n".join(parts)

def build_chain(llm):
    prompt = ChatPromptTemplate.from_messages([
        ("system", SYSTEM_PROMPT),
        ("human", "Context:\n{context}\n\nQuestion: {question}")
    ])

    chain = prompt | llm
    return chain

def answer_query(query: str, chain, retriever, llm) -> dict:
    rewritten = rewrite_query(query, llm)
    docs = retriever.retrieve(rewritten)
    context = format_docs(docs)
    
    response = chain.invoke({
        "context": context,
        "question": query
    })

    sources = [{
        "file": d.metadata.get("file_path"),
        "lines": f"{d.metadata.get('start_line')}-{d.metadata.get('end_line')}",
        "symbol": d.metadata.get("symbol_name"),
        "lang": d.metadata.get("language"),
        "content": d.page_content
    } for d in docs]

    return {"answer": response.content, "sources": sources}
