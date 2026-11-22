import { Icon } from '../../shared/ui/Icon';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type {
  DocumentCategory,
  DocumentDetail,
  DocumentSummary,
  RecordPage,
  UploadStatus,
} from '@kvg/contracts';
import { DocumentDetails } from './DocumentDetails';
import { documentStateLabel } from './document-format';
import { AuthRequestError } from '../../shared/api/session-http';
import {
  categories,
  uploadAvailability,
  createUpload,
  receiveUpload,
  uploadStatus,
  listDocuments,
  getDocument,
} from './documents-api';

const labels = {
  RECIBIENDO: 'Pendiente de recepción',
  PENDIENTE_VERIFICACION: 'En análisis',
  HABILITADO: 'Archivo disponible',
  RECHAZADO: 'Archivo rechazado',
  ERROR_VERIFICACION: 'Análisis pendiente de reintento',
  ABANDONADO: 'Carga abandonada',
};
export function CaseDocuments({
  caseId,
  canUpload,
  canDownload,
  reviewFirst,
  onAccessFailure,
  onOpenCase,
}: {
  caseId: string;
  canUpload: boolean;
  canDownload: boolean;
  reviewFirst: boolean;
  onAccessFailure: (status: number) => void;
  onOpenCase?: (id: string) => void;
}) {
  const [page, setPage] = useState<RecordPage<DocumentSummary> | null>(null);
  const [catalog, setCatalog] = useState<DocumentCategory[]>([]);
  const [uploadsEnabled, setUploadsEnabled] = useState<boolean | null>(null);
  const [beta, setBeta] = useState(false);
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  function showList() {
    setDetail(null);
    requestAnimationFrame(() => listHeading.current?.focus());
  }

  const [file, setFile] = useState<File | null>(null),
    [name, setName] = useState(''),
    [categoryId, setCategory] = useState(''),
    [reason, setReason] = useState('Carga inicial.');
  const [requestId, setRequest] = useState(() => crypto.randomUUID()),
    [locked, setLocked] = useState(false),
    [status, setStatus] = useState<UploadStatus | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const active = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action(controller.signal);
    } catch (failure) {
      if (!controller.signal.aborted) {
        if (
          failure instanceof AuthRequestError &&
          [401, 403].includes(failure.status)
        ) {
          setPage(null);
          setDetail(null);
          onAccessFailure(failure.status);
        }
        setError(
          failure instanceof Error
            ? failure.message
            : 'No se pudo completar la operación documental.',
        );
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  async function loadPage(offset: number, signal: AbortSignal) {
    try {
      setPage(await listDocuments(caseId, offset, signal));
    } catch (failure) {
      if (!signal.aborted) setPage(null);
      throw failure;
    }
  }
  async function refreshUploadAvailability(signal: AbortSignal) {
    if (!canUpload) return;
    const availability = await uploadAvailability(signal);
    if (availability.enabled) setCatalog(await categories(signal));
    setBeta(availability.beta === true);
    setUploadsEnabled(availability.enabled);
  }

  useEffect(() => {
    setUploadsEnabled(null);
    void run(async (signal) => {
      await loadPage(0, signal);
      await refreshUploadAvailability(signal);
    });
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [caseId, canUpload]);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || status || !canUpload || uploadsEnabled !== true) return;
    void run(async (signal) => {
      if (!file.size || file.size > 20_000_000)
        throw new Error('El archivo debe tener entre 1 byte y 20 MB.');
      setLocked(true);
      const created = await createUpload(
        {
          requestId,
          caseId,
          name: name.trim(),
          categoryId,
          originalName: file.name,
          reason: reason.trim(),
        },
        signal,
      );
      const received = await receiveUpload(created, file, signal);
      setStatus(received);
      await loadPage(0, signal);
      if (received.state === 'PENDIENTE_VERIFICACION')
        setNotice(
          beta
            ? 'Archivo recibido. Actualiza documentos para consultar su disponibilidad en la beta.'
            : 'Archivo recibido. Permanecerá bloqueado hasta completar el análisis.',
        );
    });
  }
  return (
    <section aria-label="Documentos del expediente" aria-busy={busy}>
      <div role="status" aria-live="polite">
        {busy && <p>Procesando documento…</p>}
        {notice && <p>{notice}</p>}
        {status && (
          <p>
            Estado de la carga:{' '}
            {beta && status.state === 'PENDIENTE_VERIFICACION'
              ? 'Preparando descarga beta'
              : labels[status.state]}
            .
          </p>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      <div hidden={detail !== null}>
        <div className="section-header">
          <h2 className="workspace-title" tabIndex={-1} ref={listHeading}>
            Documentos del expediente
          </h2>
          <button
            className="button-secondary"
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async (signal) => {
                if (status) setStatus(await uploadStatus(status.id, signal));
                await loadPage(page?.offset ?? 0, signal);
                await refreshUploadAvailability(signal);
              })
            }
          >
            Actualizar documentos
          </button>
        </div>
        {canUpload && uploadsEnabled === false && (
          <p role="status">
            Las cargas nuevas están pausadas. Usa Actualizar documentos para
            volver a comprobar la disponibilidad.
          </p>
        )}
        {canUpload && uploadsEnabled === true && (
          <details className="upload-panel">
            <summary>
              <Icon name="upload" />
              Subir documento
            </summary>
            <p>
              PDF, DOCX, JPG o PNG hasta 20 MB.{' '}
              {beta
                ? 'Beta sin análisis antimalware. Usa archivos ficticios.'
                : 'El archivo se analiza antes de quedar disponible.'}
            </p>
            <form onSubmit={submit}>
              <fieldset disabled={busy || locked}>
                <legend>Archivo y clasificación</legend>
                <p>
                  <label htmlFor="document-file">Archivo</label>
                  <input
                    ref={fileInput}
                    id="document-file"
                    type="file"
                    accept=".pdf,.docx,.jpg,.jpeg,.png"
                    required
                    onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  />
                </p>
                <p>
                  <label htmlFor="document-name">Nombre del documento</label>
                  <input
                    id="document-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    maxLength={200}
                    pattern=".*\S.*"
                  />
                </p>
                <p>
                  <label htmlFor="document-category">Categoría</label>
                  <select
                    id="document-category"
                    value={categoryId}
                    onChange={(e) => setCategory(e.target.value)}
                    required
                  >
                    <option value="">Selecciona una categoría</option>
                    {catalog.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </p>
                <p>
                  <label htmlFor="document-reason">
                    Motivo de incorporación
                  </label>
                  <input
                    id="document-reason"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    maxLength={2000}
                    required
                    pattern=".*\S.*"
                  />
                </p>
                {!locked && (
                  <button type="submit">
                    {beta ? 'Subir archivo' : 'Enviar a análisis'}
                  </button>
                )}
              </fieldset>
              {locked && (
                <div className="actions">
                  {!status && (
                    <button type="submit" disabled={busy}>
                      Reintentar el mismo archivo
                    </button>
                  )}
                  <button
                    className="button-secondary"
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setLocked(false);
                      setStatus(null);
                      setRequest(crypto.randomUUID());
                      setFile(null);
                      setName('');
                      setCategory('');
                      setReason('Carga inicial.');
                      setNotice('');
                      setError('');
                      requestAnimationFrame(() => fileInput.current?.focus());
                      if (fileInput.current) fileInput.current.value = '';
                    }}
                  >
                    Preparar otra carga
                  </button>
                </div>
              )}
            </form>
          </details>
        )}
        {!busy && page?.items.length === 0 && (
          <p>Este expediente no tiene documentos visibles.</p>
        )}
        {page && page.items.length > 0 && (
          <div
            className="table-wrap"
            role="region"
            aria-label="Documentos del expediente"
            tabIndex={0}
          >
            <table>
              <caption className="sr-only">
                Documentos autorizados del expediente
              </caption>
              <thead>
                <tr>
                  <th scope="col">Documento</th>
                  <th scope="col">Versión</th>
                  <th scope="col">Estado</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <button
                        className="table-link"
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void run(async (signal) =>
                            setDetail(await getDocument(d.id, signal)),
                          )
                        }
                      >
                        <Icon name="file" />
                        {d.name}
                      </button>
                    </td>
                    <td>
                      {d.number === null ? 'Sin publicar' : `v${d.number}`}
                    </td>
                    <td>
                      <span className="badge">
                        {d.status
                          ? documentStateLabel(d.status)
                          : 'No disponible'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {page && (page.offset > 0 || page.hasMore) && (
          <p className="actions">
            <button
              className="button-secondary"
              type="button"
              disabled={busy || !page.offset}
              onClick={() =>
                void run((signal) =>
                  loadPage(Math.max(0, page.offset - page.limit), signal),
                )
              }
            >
              Documentos anteriores
            </button>
            <button
              className="button-secondary"
              type="button"
              disabled={busy || !page.hasMore}
              onClick={() =>
                void run((signal) => loadPage(page.offset + page.limit, signal))
              }
            >
              Documentos siguientes
            </button>
          </p>
        )}
      </div>
      {detail && (
        <DocumentDetails
          key={`${detail.id}:${detail.revision}`}
          detail={detail}
          busy={busy}
          canDownload={canDownload}
          reviewFirst={reviewFirst}
          onBack={showList}
          run={run}
          {...(onOpenCase && detail.caseId !== caseId ? { onOpenCase } : {})}
          onDownload={() => setNotice('Descarga autorizada.')}
          onRetired={async (id, signal) => {
            showList();
            setPage(null);
            setNotice(`Documento retirado. ID para recuperación ${id}`);
            await loadPage(0, signal);
          }}
          onRefresh={() =>
            void run(async (signal) =>
              setDetail(await getDocument(detail.id, signal)),
            )
          }
          onSaved={async (id, signal, message) => {
            const updated = await getDocument(id, signal);
            setDetail(updated);
            await loadPage(0, signal);
            setNotice(message);
          }}
        />
      )}
    </section>
  );
}
