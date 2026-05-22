import tree_sitter_python as tspy
import tree_sitter_javascript as tsjs
from tree_sitter import Language, Parser
from dataclasses import dataclass
from typing import List, Dict, Any
import logging

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

try:
    PY_LANGUAGE = Language(tspy.language())
    JS_LANGUAGE = Language(tsjs.language())
except Exception as e:
    logger.error(f"Failed to load tree-sitter languages: {e}")
    PY_LANGUAGE = None
    JS_LANGUAGE = None

@dataclass
class CodeChunk:
    content: str
    metadata: Dict[str, Any]

def get_node_text(node, source_bytes: bytes) -> str:
    return source_bytes[node.start_byte:node.end_byte].decode("utf8")

def extract_docstring_python(node, source_bytes: bytes) -> str:
    body = node.child_by_field_name("body")
    if body and body.type == "block":
        first_child = body.children[0]
        if first_child.type == "expression_statement":
            string_node = first_child.children[0]
            if string_node.type == "string":
                return get_node_text(string_node, source_bytes)
    return ""

def chunk_file(filepath: str, source: str, language_name: str) -> List[CodeChunk]:
    if language_name == "python" and PY_LANGUAGE:
        lang = PY_LANGUAGE
        target_types = {"function_definition", "class_definition"}
    elif language_name in ["javascript", "typescript"] and JS_LANGUAGE:
        lang = JS_LANGUAGE
        target_types = {
            "function_declaration", "arrow_function",
            "method_definition", "class_declaration"
        }
    else:
        return _fallback_chunk(filepath, source, language_name)
    
    parser = Parser(lang)
    source_bytes = source.encode("utf8")
    tree = parser.parse(source_bytes)
    chunks = []
    lines = source.splitlines()

    def visit(node):
        if node.type in target_types:
            start = node.start_point[0]
            end = min(node.end_point[0] + 1, len(lines))
            body = "\n".join(lines[start:end])
            
            name_node = node.child_by_field_name("name")
            symbol = get_node_text(name_node, source_bytes) if name_node else "anonymous"

            docstring = ""
            if language_name == "python":
                docstring = extract_docstring_python(node, source_bytes)

            chunks.append(CodeChunk(
                content=body,
                metadata={
                    "file_path": filepath,
                    "language": language_name,
                    "chunk_type": node.type,
                    "symbol_name": symbol,
                    "start_line": start + 1,
                    "end_line": end,
                    "docstring": docstring[:300],
                    "calls": "",
                    "char_count": len(body),
                }
            ))
        for child in node.children:
            visit(child)

    visit(tree.root_node)
    
    if not chunks:
        return _fallback_chunk(filepath, source, language_name)
        
    return chunks

def _fallback_chunk(filepath: str, source: str, language_name: str) -> List[CodeChunk]:
    from langchain_text_splitters import RecursiveCharacterTextSplitter
    splitter = RecursiveCharacterTextSplitter(chunk_size=1000, chunk_overlap=100)
    parts = splitter.split_text(source)
    return [CodeChunk(content=p, metadata={
        "file_path": filepath, "language": language_name,
        "chunk_type": "fallback", "symbol_name": "",
        "start_line": 0, "end_line": 0,
        "docstring": "", "calls": "", "char_count": len(p)
    }) for p in parts]
