'use client';

import { useParams } from 'next/navigation';
import { Card, PageHeader } from '@/components/ui';

// Destino do link enviado por e-mail no envio agendado: o download exige sessão.
export default function ExportDownload() {
  const { id } = useParams<{ id: string }>();
  return (
    <>
      <PageHeader back={{ href: '/relatorios', label: 'Relatórios' }} title="Relatório agendado" />
      <Card>
        <p className="text-sm">O arquivo fica disponível por 24 horas a partir do envio.</p>
        <a className="mt-4 inline-block rounded-lg bg-action px-4 py-2 text-sm font-medium text-white" href={`/api/reports/exports/${id}/download`}>Baixar arquivo</a>
        <p className="mt-3 text-xs text-slate-500">Se o link tiver expirado, gere o relatório de novo em Relatórios.</p>
      </Card>
    </>
  );
}
