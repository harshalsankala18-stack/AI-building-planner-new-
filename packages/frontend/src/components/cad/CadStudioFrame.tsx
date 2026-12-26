import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CadFloorDocument,
  CadHostMessage,
  CadStudioMessage,
} from '@ai-floor-planner/interop/cad-bridge';
import { authService } from '../../services/auth-service';

interface Props {
  projectId: string;
  floors: readonly { id: string; name: string }[];
  floorId: string;
  canonicalVersion: number;
  syncNonce?: number;
  onSwitchFloor: (id: string) => void;
}

type OpenFloor = Pick<CadFloorDocument, 'floorId' | 'revision' | 'filename'> & {
  url: string;
};
interface Snapshot {
  id: string;
  action: 'save' | 'download';
  floor: OpenFloor;
  generation: number;
  timeout: number;
}

async function request(
  url: string,
  method: string,
  body?: unknown,
  signal?: AbortSignal,
) {
  const res = await fetch(url, {
    method,
    credentials: 'include',
    headers: authService.getAuthHeaders(
      body === undefined ? {} : { 'Content-Type': 'application/json' },
    ),
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const result = await res.json().catch(() => undefined);
    throw new Error(
      result?.error?.message || 'CAD request failed (HTTP ' + res.status + ').',
    );
  }
  return res;
}

export function CadStudioFrame({
  projectId,
  floors,
  floorId,
  canonicalVersion,
  syncNonce = 0,
  onSwitchFloor,
}: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const editGeneration = useRef(0);
  const pending = useRef<Snapshot | null>(null);
  const loading = useRef<OpenFloor | null>(null);
  const lastVersionRef = useRef<{ projectId: string; canonicalVersion: number; syncNonce: number } | null>(null);
  const [ready, setReady] = useState(false);
  const [opened, setOpened] = useState<OpenFloor | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [dark, setDark] = useState(true);
  const [reload, setReload] = useState(0);
  const freshOnce = useRef(false);
  const floorName = floors.find((f) => f.id === floorId)?.name ?? floorId;
  const url =
    '/api/projects/' +
    encodeURIComponent(projectId) +
    '/cad-dxf/' +
    encodeURIComponent(floorId) + '?expectedVersion=' + canonicalVersion;
  const post = useCallback(
    (message: CadHostMessage) =>
      frame.current?.contentWindow?.postMessage(message, location.origin),
    [],
  );

  useEffect(() => {
    let active = true;
    const receive = async (event: MessageEvent<CadStudioMessage>) => {
      if (
        event.origin !== location.origin ||
        event.source !== frame.current?.contentWindow ||
        !event.data
      )
        return;
      const msg = event.data;
      switch (msg.type) {
        case 'CAD_READY':
          setReady(true);
          break;
        case 'CAD_LOADED': {
          const floor = loading.current;
          if (
            floor &&
            floor.floorId === msg.floorId &&
            floor.revision === msg.revision
          ) {
            loading.current = null;
            setOpened(floor);
            setDirty(false);
            setNotice('');
          }
          break;
        }
        case 'CAD_DIRTY_STATE':
          editGeneration.current++;
          setDirty(msg.dirty);
          break;
        case 'CAD_ERROR':
          setNotice(msg.message);
          break;
        case 'CAD_EXPORTED_DXF': {
          const job = pending.current;
          if (
            !job ||
            job.id !== msg.requestId ||
            job.floor.floorId !== msg.floorId
          )
            return;
          clearTimeout(job.timeout);
          pending.current = null;
          try {
            if (job.action === 'save') {
              await request(job.floor.url, 'PUT', {
                dxfText: msg.dxfText,
                baseRevision: job.floor.revision,
              });
              if (active) {
                if (job.generation === editGeneration.current) setDirty(false);
                setNotice('CAD edits saved');
              }
            } else {
              const blob = URL.createObjectURL(
                new Blob([msg.dxfText], { type: 'application/dxf' }),
              );
              const a = document.createElement('a');
              a.href = blob;
              a.download = job.floor.filename;
              a.click();
              window.setTimeout(() => URL.revokeObjectURL(blob), 1000);
            }
          } catch (e) {
            if (active)
              setNotice(e instanceof Error ? e.message : 'CAD export failed.');
          } finally {
            if (active) setBusy(false);
          }
          break;
        }
      }
    };
    window.addEventListener('message', receive);
    return () => {
      active = false;
      window.removeEventListener('message', receive);
      if (pending.current) clearTimeout(pending.current.timeout);
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const prevMeta = lastVersionRef.current;
    const canonicalChanged =
      prevMeta !== null &&
      prevMeta.projectId === projectId &&
      (prevMeta.canonicalVersion !== canonicalVersion || prevMeta.syncNonce !== syncNonce);
    lastVersionRef.current = { projectId, canonicalVersion, syncNonce };
    const fresh = freshOnce.current || canonicalChanged;
    freshOnce.current = false;
    loading.current = null;
    setOpened(null);
    setNotice('Loading drawing...');
    void (async () => {
      try {
        const res = await request(
          url + (fresh ? '&fresh=true' : ''),
          'GET',
          undefined,
          controller.signal,
        );
        const doc: CadFloorDocument = await res.json();
        if (controller.signal.aborted) return;
        if (doc.floorId !== floorId)
          throw new Error('The drawing belongs to a different floor.');
        loading.current = {
          url,
          floorId,
          revision: doc.revision,
          filename: doc.filename,
        };
        post({
          type: 'LOAD_DXF',
          projectId,
          floorId,
          floorName,
          revision: doc.revision,
          dxfText: doc.dxfText,
          filename: doc.filename,
          forceReload: fresh,
        });
      } catch (e) {
        if (!controller.signal.aborted)
          setNotice(e instanceof Error ? e.message : 'Could not load drawing.');
      }
    })();
    return () => controller.abort();
  }, [
    projectId,
    floorId,
    floorName,
    url,
    canonicalVersion,
    syncNonce,
    ready,
    reload,
    post,
  ]);

  const snapshot = (action: Snapshot['action']) => {
    if (!opened || opened.url !== url || busy || pending.current) return;
    const id = crypto.randomUUID();
    setBusy(true);
    pending.current = {
      id,
      action,
      floor: opened,
      generation: editGeneration.current,
      timeout: window.setTimeout(() => {
        pending.current = null;
        setBusy(false);
        setNotice('The CAD editor did not return the drawing.');
      }, 15000),
    };
    post({ type: 'REQUEST_DXF_SNAPSHOT', requestId: id });
  };
  const reset = async () => {
    if (busy || !opened || opened.url !== url) return;
    setBusy(true);
    try {
      await request(url, 'DELETE');
      freshOnce.current = true;
      setReload((n) => n + 1);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Could not reset drawing.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      aria-label="CAD Editor"
      className="relative flex h-full min-h-0 flex-col"
    >
      <div
        data-testid="cad-context-bar"
        className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[#E2DDD5] bg-white px-3 text-xs text-[#181D23]"
      >
        <div
          className="flex min-w-0 items-center gap-1 overflow-x-auto"
          aria-label="CAD floors"
        >
          {floors.map((f) => (
            <button
              type="button"
              key={f.id}
              data-testid={'cad-floor-' + f.id}
              aria-pressed={f.id === floorId}
              disabled={busy}
              className="shrink-0 rounded px-2 py-1 aria-pressed:bg-amber-100"
              onClick={() => onSwitchFloor(f.id)}
            >
              {f.name.replace(/_PLAN$/i, '').replace(/_/g, ' ')}
            </button>
          ))}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <button
            type="button"
            data-testid="cad-save-btn"
            disabled={!opened || busy}
            onClick={() => snapshot('save')}
          >
            Save CAD Edits{dirty ? ' *' : ''}
          </button>
          <button
            type="button"
            data-testid="cad-reset-from-2d-btn"
            disabled={!opened || busy}
            onClick={() => void reset()}
          >
            Sync Fresh from 2D
          </button>
          <button
            type="button"
            data-testid="cad-download-dxf-btn"
            disabled={!opened || busy}
            onClick={() => snapshot('download')}
          >
            Download .DXF
          </button>
          <button
            type="button"
            disabled={!ready}
            onClick={() => {
              post({ type: 'SET_THEME', theme: dark ? 'light' : 'dark' });
              setDark(!dark);
            }}
          >
            {dark ? 'Light' : 'Dark'} Canvas
          </button>
        </div>
      </div>
      <iframe
        ref={frame}
        title="CAD Studio"
        src="/cad-studio/"
        className="min-h-0 w-full flex-1 border-0"
      />
      {notice && (
        <div
          role="status"
          className="absolute bottom-3 right-3 rounded bg-white text-[#181D23] px-3 py-2 text-xs shadow"
        >
          {notice}
        </div>
      )}
    </section>
  );
}
