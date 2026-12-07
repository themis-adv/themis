import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'THEMIS — Software Jurídico', template: '%s · THEMIS' },
  description: 'Gestão de escritório de advocacia: clientes, casos, processos e equipe.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body className="min-h-screen font-sans antialiased">
        <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2 focus:text-navy">Pular para o conteúdo</a>
        {children}
      </body>
    </html>
  );
}
