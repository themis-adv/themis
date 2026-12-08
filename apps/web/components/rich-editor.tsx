'use client';

import { useEffect, useRef } from 'react';

const TOOLS: [string, string, string?][] = [
  ['bold', 'Negrito'], ['italic', 'Itálico'], ['underline', 'Sublinhado'],
  ['formatBlock', 'Título', 'h2'], ['formatBlock', 'Parágrafo', 'p'], ['insertUnorderedList', 'Lista'], ['insertOrderedList', 'Lista numerada'],
  ['justifyLeft', 'Esquerda'], ['justifyCenter', 'Centro'], ['justifyFull', 'Justificar'],
];

/**
 * Editor simples de minutas. O HTML é sempre limpo no servidor (lista de tags permitidas);
 * aqui só se oferece a formatação que o servidor aceita.
 */
export function RichEditor({ value, onChange, readOnly, label }: { value: string; onChange?: (html: string) => void; readOnly?: boolean; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current && ref.current.innerHTML !== value) ref.current.innerHTML = value;
  }, [value]);
  const run = (cmd: string, arg?: string) => {
    document.execCommand(cmd, false, arg);
    ref.current?.focus();
    onChange?.(ref.current?.innerHTML ?? '');
  };
  return (
    <div className="rounded-lg border border-slate-300 dark:border-slate-600">
      {!readOnly && (
        <div role="toolbar" aria-label="Formatação" className="flex flex-wrap gap-1 border-b border-slate-200 p-1 dark:border-slate-700">
          {TOOLS.map(([c, l, a]) => (
            <button key={l} type="button" className="rounded px-2 py-1 text-xs hover:bg-slate-100 dark:hover:bg-slate-800" onMouseDown={(e) => { e.preventDefault(); run(c, a); }}>{l}</button>
          ))}
        </div>
      )}
      <div
        ref={ref}
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        aria-readonly={readOnly || undefined}
        contentEditable={!readOnly}
        suppressContentEditableWarning
        onInput={() => onChange?.(ref.current?.innerHTML ?? '')}
        className="doc-body prose-sm min-h-[320px] max-w-none space-y-2 p-4 text-sm leading-relaxed focus:outline-none [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:pl-6 [&_ul]:list-disc [&_ul]:pl-6"
      />
    </div>
  );
}

/** HTML já limpo pelo servidor, só para leitura. */
export function DocHtml({ html }: { html: string }) {
  return <div className="max-w-none space-y-2 text-sm leading-relaxed [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:pl-6 [&_ul]:list-disc [&_ul]:pl-6" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Baixa um arquivo da API com a sessão e devolve um blob URL (pré-visualização sem iframe externo). */
export async function blobUrl(path: string) {
  const res = await fetch(`/api${path}`, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`Falha ao abrir arquivo (${res.status})`);
  return URL.createObjectURL(await res.blob());
}
