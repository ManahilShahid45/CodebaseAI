from langchain_openai import ChatOpenAI
from langchain_core.prompts import PromptTemplate
import os

REWRITE_PROMPT = PromptTemplate.from_template("""
You are a code search assistant. Rewrite the following query as a list of
specific code terms (function names, class names, variable patterns, logic keywords).
Return only a single search string, no explanation.

Query: {query}
Search string:""")

def rewrite_query(query: str, llm) -> str:
    chain = REWRITE_PROMPT | llm
    result = chain.invoke({"query": query})
    return result.content.strip()
