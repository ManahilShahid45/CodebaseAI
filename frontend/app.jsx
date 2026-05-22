const { useState, useEffect, useRef } = React;

const App = () => {
    const [repoPath, setRepoPath] = useState('');
    const [repoUrl, setRepoUrl] = useState('');
    const [isIndexing, setIsIndexing] = useState(false);
    const [indexingStatus, setIndexingStatus] = useState('');
    const [indexingProgress, setIndexingProgress] = useState(0);
    const [repoId, setRepoId] = useState(null);
    const [query, setQuery] = useState('');
    const [isSearching, setIsSearching] = useState(false);
    const [messages, setMessages] = useState([
        { role: 'assistant', content: 'Welcome to Codebase Assistant! Enter a local repository path or GitHub URL to begin.' }
    ]);
    
    // Professional states
    const [savedRepos, setSavedRepos] = useState([]);
    const [searchFilter, setSearchFilter] = useState('');
    const [activeRepoStats, setActiveRepoStats] = useState(null);
    const [activeSourceFile, setActiveSourceFile] = useState(null);
    const [copySuccess, setCopySuccess] = useState(false);
    
    const messagesEndRef = useRef(null);
    
    const scrollToBottom = () => {
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
    
    useEffect(() => {
        scrollToBottom();
    }, [messages]);

    // Fetch lists and stats
    const fetchSavedRepos = async () => {
        try {
            const res = await fetch('http://127.0.0.1:8000/api/repos');
            if (res.ok) {
                const data = await res.json();
                setSavedRepos(data);
            }
        } catch (e) {
            console.error("Error fetching saved repos:", e);
        }
    };

    const fetchRepoStats = async (id) => {
        try {
            const res = await fetch(`http://127.0.0.1:8000/api/repos/${id}/stats`);
            if (res.ok) {
                const data = await res.json();
                setActiveRepoStats(data);
            }
        } catch (e) {
            console.error("Error fetching repo stats:", e);
        }
    };

    // Load initial data and restore active session
    useEffect(() => {
        fetchSavedRepos();
        const savedId = localStorage.getItem('activeRepoId');
        if (savedId) {
            setRepoId(savedId);
            fetchRepoStats(savedId);
        }
    }, []);

    const handleSelectRepo = (id) => {
        setRepoId(id);
        localStorage.setItem('activeRepoId', id);
        fetchRepoStats(id);
        setActiveSourceFile(null);
    };

    const handleIndex = async () => {
        if (!repoPath && !repoUrl) return;
        
        setIsIndexing(true);
        setIndexingStatus('Initiating connection...');
        setIndexingProgress(5);
        
        try {
            const res = await fetch('http://127.0.0.1:8000/api/index', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ repo_path: repoPath || null, repo_url: repoUrl || null })
            });

            if (!res.ok) {
                const data = await res.json();
                alert(data.detail || 'An indexing error occurred.');
                setIsIndexing(false);
                return;
            }

            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';

            while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                
                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split(/\r?\n|\r/);
                buffer = lines.pop();

                for (const line of lines) {
                    if (line.trim()) {
                        let data;
                        try {
                            data = JSON.parse(line);
                        } catch (err) {
                            console.error("Failed to parse line:", JSON.stringify(line), err);
                            throw new Error(`JSON.parse failed on: "${line.substring(0, 100)}". Error: ${err.message}`);
                        }
                        
                        if (data.status === 'progress') {
                            const msg = data.message;
                            setIndexingStatus(msg);
                            
                            if (msg.includes('Cloning')) {
                                setIndexingProgress(15);
                            } else if (msg.includes('Scanning')) {
                                setIndexingProgress(25);
                            } else if (msg.includes('Chunking')) {
                                setIndexingProgress(35);
                            } else if (msg.includes('Building vector')) {
                                setIndexingProgress(50);
                            } else if (msg.includes('Indexed')) {
                                const match = msg.match(/Indexed (\d+)\/(\d+) chunks/);
                                if (match) {
                                    const current = parseInt(match[1]);
                                    const total = parseInt(match[2]);
                                    const pct = 50 + Math.round((current / total) * 40);
                                    setIndexingProgress(pct);
                                }
                            } else if (msg.includes('Building hybrid')) {
                                setIndexingProgress(95);
                            }
                        } else if (data.status === 'success') {
                            setRepoId(data.repo_id);
                            localStorage.setItem('activeRepoId', data.repo_id);
                            fetchSavedRepos();
                            fetchRepoStats(data.repo_id);
                            setIndexingProgress(100);
                            setIndexingStatus('Completed!');
                            setMessages(prev => [...prev, { 
                                role: 'assistant', 
                                content: `Successfully indexed repository! Extracted **${data.chunks_indexed} AST chunks** (including markdown/documentation files). Ask me anything about the codebase.` 
                            }]);
                        } else if (data.status === 'error') {
                            alert('Indexing failed: ' + data.message);
                            setIndexingStatus('Failed');
                            setIndexingProgress(0);
                        }
                    }
                }
            }
        } catch (e) {
            alert('Failed to connect to backend: ' + e.message);
            setIndexingStatus('Connection Error');
            setIndexingProgress(0);
        }
        setIsIndexing(false);
    };

    const sendQuery = async (queryText) => {
        if (!queryText.trim() || !repoId) return;
        
        setQuery('');
        setMessages(prev => [...prev, { role: 'user', content: queryText }]);
        setIsSearching(true);
        setActiveSourceFile(null); // Close code viewer on new query
        
        try {
            const res = await fetch('http://127.0.0.1:8000/api/query', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ query: queryText, repo_id: repoId })
            });
            const data = await res.json();
            
            if (res.ok) {
                setMessages(prev => [...prev, { 
                    role: 'assistant', 
                    content: data.answer, 
                    sources: data.sources 
                }]);
            } else {
                setMessages(prev => [...prev, { role: 'assistant', content: `Error: ${data.detail}` }]);
            }
        } catch (e) {
            setMessages(prev => [...prev, { role: 'assistant', content: `Connection error: ${e.message}` }]);
        }
        setIsSearching(false);
    };

    const handleSend = () => {
        sendQuery(query);
    };

    const handleKeyDown = (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
    };

    const handleCopyCode = (content) => {
        navigator.clipboard.writeText(content);
        setCopySuccess(true);
        setTimeout(() => setCopySuccess(false), 2000);
    };

    return (
        <div className="layout-container">
            <aside className="sidebar">
                <div className="logo-container">
                    <i className="fa-solid fa-layer-group logo-icon"></i>
                    <span className="logo-text">CodebaseAI</span>
                </div>
                
                <div className="glass" style={{ padding: '1.25rem', borderRadius: '12px', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <h3 style={{ fontSize: '0.9rem', fontWeight: '600' }}>Index New Repository</h3>
                    
                    <div className="input-group">
                        <label className="input-label">Local Path</label>
                        <input 
                            type="text" 
                            className="input-field" 
                            placeholder="C:/projects/my-app"
                            value={repoPath}
                            onChange={(e) => { setRepoPath(e.target.value); setRepoUrl(''); }}
                        />
                    </div>
                    
                    <div style={{ textAlign: 'center', fontSize: '0.75rem', color: 'var(--text-muted)' }}>OR</div>
                    
                    <div className="input-group">
                        <label className="input-label">GitHub URL</label>
                        <input 
                            type="text" 
                            className="input-field" 
                            placeholder="https://github.com/user/repo.git"
                            value={repoUrl}
                            onChange={(e) => { setRepoUrl(e.target.value); setRepoPath(''); }}
                        />
                    </div>
                    
                    <button 
                        className="btn" 
                        onClick={handleIndex} 
                        disabled={isIndexing || (!repoPath && !repoUrl)}
                        style={{ marginTop: '0.25rem' }}
                    >
                        {isIndexing ? (
                            <><i className="fa-solid fa-sync fa-spin"></i> Processing...</>
                        ) : (
                            <><i className="fa-solid fa-bolt"></i> Index Codebase</>
                        )}
                    </button>

                    {isIndexing && (
                        <div className="progress-card animate-fade-in" style={{ marginTop: '0.5rem' }}>
                            <div className="progress-info" style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', marginBottom: '0.5rem' }}>
                                <span className="progress-status" style={{ fontWeight: '500', color: 'var(--text-main)', maxWidth: '75%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {indexingStatus}
                                </span>
                                <span className="progress-percent" style={{ fontWeight: '600', color: 'var(--accent-hover)' }}>{indexingProgress}%</span>
                            </div>
                            <div className="progress-bar-bg" style={{ height: '6px', background: 'rgba(255,255,255,0.08)', borderRadius: '4px', overflow: 'hidden' }}>
                                <div className="progress-bar-fill" style={{ height: '100%', width: `${indexingProgress}%`, background: 'var(--gradient-1)', transition: 'width 0.4s cubic-bezier(0.4, 0, 0.2, 1)', boxShadow: '0 0 8px var(--accent-glow)' }}></div>
                            </div>
                        </div>
                    )}
                </div>

                {/* Saved Workspaces */}
                <div className="glass" style={{ padding: '1.25rem', borderRadius: '12px', display: 'flex', flexDirection: 'column', gap: '0.75rem', marginTop: '0.1rem' }}>
                    <h3 style={{ fontSize: '0.9rem', fontWeight: '600', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span>Saved Workspaces</span>
                        <span className="badge" style={{ background: 'rgba(255,255,255,0.08)', padding: '0.1rem 0.4rem', borderRadius: '4px', fontSize: '0.7rem' }}>{savedRepos.length}</span>
                    </h3>
                    
                    {savedRepos.length > 0 && (
                        <div className="search-wrapper" style={{ position: 'relative' }}>
                            <input 
                                type="text"
                                className="input-field"
                                placeholder="Search workspaces..."
                                value={searchFilter}
                                onChange={(e) => setSearchFilter(e.target.value)}
                                style={{ width: '100%', padding: '0.5rem 0.75rem 0.5rem 2rem', fontSize: '0.8rem' }}
                            />
                            <i className="fa-solid fa-magnifying-glass" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', fontSize: '0.75rem', color: 'var(--text-muted)' }}></i>
                        </div>
                    )}
                    
                    <div className="repo-list" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', maxHeight: '140px', overflowY: 'auto', paddingRight: '2px' }}>
                        {savedRepos.length === 0 ? (
                            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontStyle: 'italic', textAlign: 'center', padding: '0.5rem' }}>No saved workspaces found.</div>
                        ) : (
                            savedRepos
                                .filter(r => r.toLowerCase().includes(searchFilter.toLowerCase()))
                                .map(r => {
                                    const isActive = repoId === r;
                                    return (
                                        <div 
                                            key={r}
                                            onClick={() => handleSelectRepo(r)}
                                            style={{
                                                padding: '0.6rem 0.75rem',
                                                borderRadius: '6px',
                                                background: isActive ? 'rgba(59, 130, 246, 0.15)' : 'rgba(255,255,255,0.02)',
                                                border: isActive ? '1px solid rgba(59, 130, 246, 0.3)' : '1px solid rgba(255,255,255,0.05)',
                                                cursor: 'pointer',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'space-between',
                                                transition: 'all 0.2s ease',
                                                fontSize: '0.8rem'
                                            }}
                                            className="repo-item-hover"
                                        >
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', overflow: 'hidden' }}>
                                                <i className="fa-regular fa-folder" style={{ color: isActive ? 'var(--accent-hover)' : 'var(--text-muted)' }}></i>
                                                <span style={{ fontWeight: isActive ? '600' : '400', color: isActive ? '#fff' : 'var(--text-main)', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>
                                                    {r.replace(/_/g, '/')}
                                                </span>
                                            </div>
                                            {isActive && <i className="fa-solid fa-check" style={{ color: '#10b981', fontSize: '0.75rem' }}></i>}
                                        </div>
                                    );
                                })
                        )}
                    </div>
                </div>

                {/* Codebase Analytics */}
                {repoId && activeRepoStats && !isIndexing && (
                    <div className="glass animate-fade-in" style={{ padding: '1.25rem', borderRadius: '12px', display: 'flex', flexDirection: 'column', gap: '0.75rem', marginTop: '0.1rem' }}>
                        <h3 style={{ fontSize: '0.9rem', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <i className="fa-solid fa-chart-simple" style={{ color: 'var(--accent)' }}></i>
                            <span>Codebase Analytics</span>
                        </h3>
                        
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '0.5rem' }}>
                            <div style={{ background: 'rgba(255,255,255,0.02)', padding: '0.5rem', borderRadius: '6px', border: '1px solid rgba(255,255,255,0.04)', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                                <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Total Files</span>
                                <span style={{ fontSize: '1.1rem', fontWeight: '700', color: '#fff' }}>{activeRepoStats.total_files}</span>
                            </div>
                            <div style={{ background: 'rgba(255,255,255,0.02)', padding: '0.5rem', borderRadius: '6px', border: '1px solid rgba(255,255,255,0.04)', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                                <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>AST Chunks</span>
                                <span style={{ fontSize: '1.1rem', fontWeight: '700', color: 'var(--accent-hover)' }}>{activeRepoStats.total_chunks}</span>
                            </div>
                            <div style={{ background: 'rgba(255,255,255,0.02)', padding: '0.5rem', borderRadius: '6px', border: '1px solid rgba(255,255,255,0.04)', display: 'flex', flexDirection: 'column', alignItems: 'center', gridColumn: 'span 2' }}>
                                <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Programmatic Symbols</span>
                                <span style={{ fontSize: '1.1rem', fontWeight: '700', color: '#a78bfa' }}>{activeRepoStats.symbol_count}</span>
                            </div>
                        </div>

                        {activeRepoStats.file_types && Object.keys(activeRepoStats.file_types).length > 0 && (
                            <div style={{ marginTop: '0.25rem' }}>
                                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '0.4rem', fontWeight: '600' }}>Composition</div>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                                    {Object.entries(activeRepoStats.file_types).map(([ext, count]) => {
                                        let color = '#94a3b8';
                                        let bg = 'rgba(148, 163, 184, 0.1)';
                                        let border = 'rgba(148, 163, 184, 0.2)';
                                        if (ext === '.py') { color = '#3b82f6'; bg = 'rgba(59, 130, 246, 0.1)'; border = 'rgba(59, 130, 246, 0.2)'; }
                                        else if (ext === '.js' || ext === '.jsx') { color = '#eab308'; bg = 'rgba(234, 179, 8, 0.1)'; border = 'rgba(234, 179, 8, 0.2)'; }
                                        else if (ext === '.ts' || ext === '.tsx') { color = '#06b6d4'; bg = 'rgba(6, 182, 212, 0.1)'; border = 'rgba(6, 182, 212, 0.2)'; }
                                        else if (ext === '.md') { color = '#10b981'; bg = 'rgba(16, 185, 129, 0.1)'; border = 'rgba(16, 185, 129, 0.2)'; }
                                        else if (ext === '.json') { color = '#ec4899'; bg = 'rgba(236, 72, 153, 0.1)'; border = 'rgba(236, 72, 153, 0.2)'; }
                                        
                                        return (
                                            <span 
                                                key={ext} 
                                                style={{ 
                                                    fontSize: '0.7rem', 
                                                    padding: '0.15rem 0.4rem', 
                                                    borderRadius: '4px', 
                                                    color: color, 
                                                    background: bg, 
                                                    border: `1px solid ${border}`,
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    gap: '0.25rem'
                                                }}
                                            >
                                                <span style={{ fontWeight: '700' }}>{ext}</span>
                                                <span style={{ opacity: 0.6 }}>({count})</span>
                                            </span>
                                        );
                                    })}
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </aside>
            
            <main className="chat-container">
                {/* Chat Top Header */}
                <div className="chat-header glass" style={{ padding: '1rem 2rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', zIndex: 5 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                        <div className="pulse-indicator" style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: repoId ? '#10b981' : '#f59e0b', boxShadow: repoId ? '0 0 8px #10b981' : '0 0 8px #f59e0b' }}></div>
                        <span style={{ fontWeight: '600', fontSize: '0.95rem' }}>
                            {repoId ? `Workspace: ${repoId.replace(/_/g, '/')}` : 'No Active Workspace'}
                        </span>
                    </div>
                    {messages.length > 1 && (
                        <button 
                            className="clear-chat-btn" 
                            onClick={() => {
                                setMessages([{ role: 'assistant', content: 'Welcome to Codebase Assistant! Enter a local repository path or GitHub URL to begin.' }]);
                                setActiveSourceFile(null);
                            }}
                            style={{ 
                                padding: '0.4rem 0.8rem', 
                                fontSize: '0.8rem', 
                                background: 'rgba(239, 68, 68, 0.1)', 
                                border: '1px solid rgba(239, 68, 68, 0.2)', 
                                color: '#ef4444',
                                borderRadius: '6px',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '0.4rem',
                                cursor: 'pointer',
                                transition: 'all 0.2s ease'
                            }}
                        >
                            <i className="fa-regular fa-trash-can"></i> Clear Chat
                        </button>
                    )}
                </div>

                <div className="chat-history">
                    {messages.map((msg, i) => (
                        <div key={i} className={`message ${msg.role}`}>
                            <div className="avatar">
                                {msg.role === 'user' ? <i className="fa-solid fa-user"></i> : <i className="fa-solid fa-robot"></i>}
                            </div>
                            <div className="message-content">
                                <div className="markdown-body" dangerouslySetInnerHTML={{ __html: marked.parse(msg.content) }} />
                                
                                {msg.sources && msg.sources.length > 0 && (
                                    <div className="sources-container">
                                        <div className="sources-title">Sources Consulted</div>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                                            {msg.sources.map((s, idx) => (
                                                <div 
                                                    key={idx} 
                                                    className="source-item clickable-source"
                                                    onClick={() => setActiveSourceFile(s)}
                                                    style={{ cursor: 'pointer' }}
                                                >
                                                    <i className="fa-regular fa-file-code" style={{ color: 'var(--accent-hover)' }}></i>
                                                    <span style={{ fontWeight: '500' }}>{s.file}</span>
                                                    {s.symbol && (
                                                        <>
                                                            <span style={{ color: 'var(--text-muted)' }}>•</span>
                                                            <code>{s.symbol}</code>
                                                        </>
                                                    )}
                                                    <span style={{ color: 'var(--text-muted)', marginLeft: 'auto', fontSize: '0.75rem' }}>lines {s.lines}</span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    ))}
                    
                    {/* Suggested Question Chips when starting up */}
                    {messages.length === 1 && repoId && (
                        <div className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', maxWidth: '600px', margin: '2rem auto 0 auto', padding: '0 1rem' }}>
                            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: '600', textAlign: 'center' }}>Suggested Questions</div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                {[
                                    { text: "What is the overall architecture of this project?", icon: "fa-sitemap" },
                                    { text: "Where are the main entry points or API routes defined?", icon: "fa-route" },
                                    { text: "Explain how the RAG model and retriever are configured.", icon: "fa-brain" }
                                ].map((chip, idx) => (
                                    <button
                                        key={idx}
                                        onClick={() => sendQuery(chip.text)}
                                        style={{
                                            padding: '0.75rem 1rem',
                                            borderRadius: '8px',
                                            background: 'rgba(255,255,255,0.02)',
                                            border: '1px solid rgba(255,255,255,0.05)',
                                            color: 'var(--text-main)',
                                            fontSize: '0.85rem',
                                            textAlign: 'left',
                                            cursor: 'pointer',
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '0.75rem',
                                            transition: 'all 0.2s ease',
                                        }}
                                        className="clickable-source"
                                    >
                                        <i className={`fa-solid ${chip.icon}`} style={{ color: 'var(--accent)', width: '16px' }}></i>
                                        <span>{chip.text}</span>
                                        <i className="fa-solid fa-arrow-right" style={{ marginLeft: 'auto', fontSize: '0.75rem', opacity: 0.5 }}></i>
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {isSearching && (
                        <div className="message assistant">
                            <div className="avatar"><i className="fa-solid fa-robot"></i></div>
                            <div className="message-content" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                <div className="loader-pulse"></div>
                                <div className="loader-pulse"></div>
                                <div className="loader-pulse"></div>
                            </div>
                        </div>
                    )}
                    <div ref={messagesEndRef} />
                </div>
                
                <div className="input-area">
                    <div className="chat-input-wrapper">
                        <textarea 
                            className="chat-input"
                            placeholder={repoId ? "Ask a question about the code..." : "Index a repository first to ask questions"}
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            onKeyDown={handleKeyDown}
                            disabled={!repoId || isSearching}
                            rows={1}
                        />
                        <button 
                            className="send-btn"
                            onClick={handleSend}
                            disabled={!query.trim() || !repoId || isSearching}
                        >
                            <i className="fa-solid fa-paper-plane"></i>
                        </button>
                    </div>
                </div>
            </main>

            {/* Code Viewer Slide-out Drawer */}
            {activeSourceFile && (
                <div 
                    className="glass animate-slide-in" 
                    style={{ 
                        width: '500px', 
                        height: '100%', 
                        borderLeft: '1px solid var(--border-color)', 
                        background: 'rgba(15, 23, 42, 0.95)', 
                        backdropFilter: 'blur(20px)',
                        display: 'flex', 
                        flexDirection: 'column',
                        zIndex: 20
                    }}
                >
                    <div className="drawer-header" style={{ padding: '1rem 1.5rem', borderBottom: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div style={{ overflow: 'hidden' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.15rem' }}>
                                <i className="fa-regular fa-file-code" style={{ color: 'var(--accent-hover)' }}></i>
                                <span style={{ fontWeight: '600', color: '#fff', fontSize: '0.9rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {activeSourceFile.file.split('/').pop()}
                                </span>
                            </div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {activeSourceFile.file}
                            </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexShrink: 0 }}>
                            <button 
                                className="copy-code-btn"
                                onClick={() => handleCopyCode(activeSourceFile.content)}
                                style={{
                                    padding: '0.4rem 0.8rem',
                                    fontSize: '0.75rem',
                                    background: copySuccess ? '#10b981' : 'rgba(255,255,255,0.05)',
                                    border: '1px solid rgba(255,255,255,0.1)',
                                    color: copySuccess ? 'white' : 'var(--text-main)',
                                    borderRadius: '6px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '0.4rem',
                                    cursor: 'pointer',
                                    transition: 'all 0.2s ease'
                                }}
                            >
                                {copySuccess ? (
                                    <><i className="fa-solid fa-circle-check"></i> Copied!</>
                                ) : (
                                    <><i className="fa-regular fa-copy"></i> Copy</>
                                )}
                            </button>
                            <button 
                                onClick={() => setActiveSourceFile(null)}
                                style={{
                                    background: 'transparent',
                                    border: 'none',
                                    color: 'var(--text-muted)',
                                    width: '32px',
                                    height: '32px',
                                    borderRadius: '50%',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    cursor: 'pointer',
                                    fontSize: '0.9rem',
                                    transition: 'all 0.2s ease'
                                }}
                            >
                                <i className="fa-solid fa-xmark"></i>
                            </button>
                        </div>
                    </div>
                    
                    <div className="drawer-body" style={{ flex: 1, overflowY: 'auto', padding: '1.25rem', fontFamily: "'Fira Code', monospace", fontSize: '0.8rem', color: '#cbd5e1', lineHeight: '1.5' }}>
                        <div style={{ display: 'flex', gap: '1rem', background: '#090d16', padding: '1.1rem 1rem', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.03)', position: 'relative', overflowX: 'auto' }}>
                            {/* Line Numbers column */}
                            <div style={{ color: 'var(--text-muted)', textAlign: 'right', userSelect: 'none', borderRight: '1px solid rgba(255,255,255,0.05)', paddingRight: '0.75rem', display: 'flex', flexDirection: 'column' }}>
                                {(() => {
                                    const linesStr = activeSourceFile.lines || "0-0";
                                    const [start, end] = linesStr.split('-').map(Number);
                                    const numLines = (end && start) ? (end - start + 1) : 1;
                                    const startVal = start || 1;
                                    return Array.from({ length: numLines }, (_, idx) => (
                                        <div key={idx}>{startVal + idx}</div>
                                    ));
                                })()}
                            </div>
                            
                            {/* Code lines */}
                            <pre style={{ margin: 0, padding: 0, background: 'transparent', border: 'none', overflowX: 'visible', flex: 1 }}>
                                <code style={{ fontFamily: "'Fira Code', monospace", whiteSpace: 'pre', color: '#cbd5e1' }}>
                                    {activeSourceFile.content}
                                </code>
                            </pre>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(<App />);
