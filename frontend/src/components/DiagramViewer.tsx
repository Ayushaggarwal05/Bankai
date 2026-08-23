import React, { useState, useEffect, useRef } from 'react';
import {
  Layers,
  Activity,
  GitFork,
  Cpu,
  Key,
  AlertTriangle,
  ShieldAlert,
  ArrowRight,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Maximize2,
  Move
} from 'lucide-react';
import mermaid from 'mermaid';

mermaid.initialize({
  startOnLoad: false,
  theme: 'dark',
  securityLevel: 'loose',
  flowchart: { useMaxWidth: false, htmlLabels: true },
  sequence: { useMaxWidth: false, showSequenceNumbers: true },
  er: { useMaxWidth: false },
  themeVariables: {
    background: '#0e1915',
    primaryColor: '#88c49e',
    primaryTextColor: '#e2e9e5',
    lineColor: '#2d6a5a',
    secondaryColor: '#142620',
    tertiaryColor: '#0a1310'
  }
});

interface DiagramViewerProps {
  projectId: string | null;
  onOpenSettings?: () => void;
}

export const DiagramViewer: React.FC<DiagramViewerProps> = ({ projectId, onOpenSettings }) => {
  const [diagType, setDiagType] = useState<'er' | 'api-flow' | 'sequence'>('sequence');
  const [mermaidCode, setMermaidCode] = useState<string>('');
  const [errorState, setErrorState] = useState<{ code: string; detail: string } | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [refreshCount, setRefreshCount] = useState<number>(0);

  // Pan & Zoom Canvas State
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const dragStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const containerRef = useRef<HTMLDivElement | null>(null);

  // Reset zoom & pan when diagram type or project changes
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [diagType, projectId]);

  useEffect(() => {
    if (!projectId) return;

    const fetchDiagram = async () => {
      setIsLoading(true);
      setErrorState(null);
      setMermaidCode('');

      try {
        const forceQuery = refreshCount > 0 ? '?force_refresh=true' : '';
        const res = await fetch(`http://localhost:8000/api/diagrams/${diagType}/${projectId}${forceQuery}`);
        if (res.ok) {
          const data = await res.json();
          if (data.error) {
            setErrorState({ code: data.code || 'GENERATION_FAILED', detail: data.detail || 'Failed to generate diagram.' });
          } else {
            setMermaidCode(data.mermaid_code || '');
          }
        } else {
          setErrorState({ code: 'SERVER_ERROR', detail: 'Failed to communicate with backend service.' });
        }
      } catch (err: any) {
        setErrorState({ code: 'NETWORK_ERROR', detail: err?.message || 'Network error occurred.' });
      } finally {
        setIsLoading(false);
      }
    };

    fetchDiagram();
  }, [projectId, diagType, refreshCount]);

  useEffect(() => {
    if (!mermaidCode || !containerRef.current || errorState) return;

    let isMounted = true;
    const renderId = `mermaid-canvas-${Date.now()}`;

    const renderDiagram = async () => {
      try {
        const { svg } = await mermaid.render(renderId, mermaidCode);
        if (isMounted && containerRef.current) {
          containerRef.current.innerHTML = svg;
        }
      } catch (err: any) {
        console.error("Mermaid rendering error:", err);
        const tempElement = document.getElementById(renderId);
        if (tempElement) {
          tempElement.remove();
        }
        if (isMounted) {
          setErrorState({
            code: 'SYNTAX_ERROR',
            detail: 'The generated diagram could not be rendered into SVG. Click below to retry diagram generation.'
          });
        }
      }
    };

    renderDiagram();

    return () => {
      isMounted = false;
      const tempElement = document.getElementById(renderId);
      if (tempElement) {
        tempElement.remove();
      }
    };
  }, [mermaidCode, errorState]);

  // Mouse wheel zoom
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const zoomFactor = e.deltaY < 0 ? 1.15 : 0.85;
    setZoom((prevZoom) => Math.min(Math.max(prevZoom * zoomFactor, 0.3), 4.0));
  };

  // Mouse drag handlers
  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return; // Left click only
    setIsDragging(true);
    dragStartRef.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    setPan({
      x: e.clientX - dragStartRef.current.x,
      y: e.clientY - dragStartRef.current.y,
    });
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  return (
    <div className="flex-1 flex flex-col h-full p-6 overflow-hidden bg-transparent animate-fade-in select-none">
      <style>{`
        .mermaid-viewport svg {
          max-width: none !important;
          width: auto !important;
          height: auto !important;
          min-width: 480px !important;
          margin: 0 auto;
        }
      `}</style>

      {/* Selectors & Canvas Controls Toolbar */}
      <div className="flex items-center justify-between gap-3 mb-4 overflow-x-auto pb-1">
        {/* Diagram Type Switcher */}
        <div className="flex gap-2">
          {[
            { key: 'sequence', label: 'Controller Sequence', icon: <Activity size={14} /> },
            { key: 'er', label: 'Database Schema ER', icon: <Layers size={14} /> },
            { key: 'api-flow', label: 'Backend Routes Flow', icon: <GitFork size={14} /> },
          ].map((btn) => (
            <button
              key={btn.key}
              onClick={() => setDiagType(btn.key as any)}
              disabled={!projectId}
              className={`px-3 py-2 text-xs rounded-xl border flex items-center gap-1.5 transition-all cursor-pointer ${
                diagType === btn.key
                  ? 'bg-[#142620] border-[#2d6a5a] text-[#88c49e] font-medium shadow-[0_0_12px_rgba(45,106,90,0.3)]'
                  : 'border-[rgba(45,106,90,0.2)] bg-[#0e1915]/60 text-[var(--txt-muted)] hover:text-white'
              }`}
              style={{ opacity: !projectId ? 0.5 : 1 }}
            >
              {btn.icon}
              {btn.label}
            </button>
          ))}
        </div>

        {/* Pan & Zoom Controls Toolbar */}
        {projectId && !isLoading && !errorState && mermaidCode && (
          <div className="flex items-center gap-1 px-2 py-1 rounded-xl bg-[#0e1915] border border-[rgba(45,106,90,0.3)] text-xs text-[var(--txt-second)] shadow-md">
            <button
              onClick={() => setZoom((z) => Math.min(z + 0.25, 4.0))}
              title="Zoom In"
              className="p-1.5 rounded-lg hover:bg-[#142620] hover:text-[#88c49e] transition-colors cursor-pointer"
            >
              <ZoomIn size={14} />
            </button>
            <button
              onClick={() => setZoom((z) => Math.max(z - 0.25, 0.3))}
              title="Zoom Out"
              className="p-1.5 rounded-lg hover:bg-[#142620] hover:text-[#88c49e] transition-colors cursor-pointer"
            >
              <ZoomOut size={14} />
            </button>

            <span className="font-mono text-[10px] px-1.5 text-[#88c49e]">
              {Math.round(zoom * 100)}%
            </span>

            <button
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              title="Reset View (100%)"
              className="p-1.5 rounded-lg hover:bg-[#142620] hover:text-[#88c49e] transition-colors cursor-pointer"
            >
              <RotateCcw size={14} />
            </button>
            <button
              onClick={() => {
                setZoom(0.85);
                setPan({ x: 0, y: 0 });
              }}
              title="Fit View"
              className="p-1.5 rounded-lg hover:bg-[#142620] hover:text-[#88c49e] transition-colors cursor-pointer"
            >
              <Maximize2 size={14} />
            </button>
            <div className="h-3 w-[1px] bg-[#2d6a5a]/40 mx-0.5" />
            <span className="flex items-center gap-1 text-[10px] text-[var(--txt-muted)] px-1">
              <Move size={11} /> Drag to Pan
            </span>
          </div>
        )}
      </div>

      {/* Rendering Viewport Canvas */}
      <div
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        className={`flex-1 relative flex items-center justify-center min-h-[400px] bg-[#0e1915]/80 asta-grid-bg p-6 border border-[rgba(45,106,90,0.3)] rounded-2xl shadow-2xl overflow-hidden ${
          isDragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        {!projectId ? (
          <span className="text-[var(--txt-muted)] text-xs font-mono">
            Register a workspace path to render flow diagrams
          </span>
        ) : isLoading ? (
          <div className="flex flex-col items-center gap-3">
            <Cpu size={32} className="animate-spin text-[#88c49e]" />
            <span className="text-xs text-[var(--txt-muted)] font-mono">
              Generating dynamic Mermaid diagram...
            </span>
          </div>
        ) : errorState ? (
          <div className="flex flex-col items-center justify-center max-w-md text-center p-6 bg-black/40 border border-[rgba(45,106,90,0.4)] rounded-2xl gap-4">
            <div className="w-12 h-12 rounded-full bg-[#142620] border border-[#2d6a5a] flex items-center justify-center text-[#88c49e]">
              {errorState.code === 'RATE_LIMITED' ? (
                <AlertTriangle size={22} className="text-amber-400" />
              ) : errorState.code === 'INVALID_KEY' ? (
                <ShieldAlert size={22} className="text-rose-400" />
              ) : (
                <Key size={22} className="text-[#88c49e]" />
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <h4 className="font-heading font-bold text-sm text-[var(--txt-primary)]">
                {errorState.code === 'RATE_LIMITED'
                  ? 'API Rate Limit Exceeded'
                  : errorState.code === 'INVALID_KEY'
                  ? 'Invalid API Key'
                  : errorState.code === 'SYNTAX_ERROR'
                  ? 'Diagram Syntax Error'
                  : errorState.code === 'NO_API_KEY'
                  ? 'Diagram Generation API Key Required'
                  : 'Diagram Generation Failed'}
              </h4>
              <p className="text-xs text-[var(--txt-muted)] leading-relaxed font-sans">
                {errorState.code === 'NO_API_KEY'
                  ? 'Dynamic architectural diagram generation requires an API Key. Please add a Gemini or Groq API key in Settings.'
                  : errorState.detail}
              </p>
            </div>

            {errorState.code === 'SYNTAX_ERROR' || errorState.code === 'GENERATION_FAILED' ? (
              <button
                onClick={() => {
                  setErrorState(null);
                  setMermaidCode('');
                  setRefreshCount((prev) => prev + 1);
                }}
                className="px-4 py-2 text-xs rounded-xl bg-[#142620] border border-[#2d6a5a] text-[#88c49e] hover:bg-[#1a332b] flex items-center gap-2 cursor-pointer font-heading font-semibold transition-all"
              >
                <Activity size={13} />
                Retry Diagram Generation
                <ArrowRight size={13} />
              </button>
            ) : onOpenSettings ? (
              <button
                onClick={onOpenSettings}
                className="px-4 py-2 text-xs rounded-xl bg-[#142620] border border-[#2d6a5a] text-[#88c49e] hover:bg-[#1a332b] flex items-center gap-2 cursor-pointer font-heading font-semibold transition-all"
              >
                <Key size={13} />
                Configure API Key in Settings
                <ArrowRight size={13} />
              </button>
            ) : null}
          </div>
        ) : (
          /* Interactive Pan/Zoom Canvas Wrapper */
          <div
            className="w-full h-full flex items-center justify-center"
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: 'center center',
              transition: isDragging ? 'none' : 'transform 0.15s cubic-bezier(0.2, 0, 0, 1)',
            }}
          >
            <div
              ref={containerRef}
              className="w-full h-full flex items-center justify-center text-center mermaid-viewport"
            />
          </div>
        )}
      </div>
    </div>
  );
};
