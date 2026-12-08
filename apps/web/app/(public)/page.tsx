import Link from 'next/link';

// Página pública (01.01): diferencia o que está disponível, em beta e planejado — sem prometer integrações inexistentes.
const FEATURES: { title: string; text: string; status: 'disponivel' | 'beta' | 'planejado' }[] = [
  { title: 'Clientes e contatos', text: 'Ficha única de pessoa física e jurídica, com validação de CPF/CNPJ, papéis por processo, mesclagem segura e importação de planilhas.', status: 'disponivel' },
  { title: 'CRM e atendimentos', text: 'Funil de captação ética, atendimentos com anotações sigilosas, propostas versionadas e conversão em caso sem retrabalho.', status: 'disponivel' },
  { title: 'Casos e processos', text: 'Pasta digital, número CNJ validado, partes e polos, recursos e apensos, sigilo por registro e encerramento com resultado.', status: 'disponivel' },
  { title: 'Consulta ao DataJud (CNJ)', text: 'Importação de processos públicos e movimentações pela API pública do CNJ, com transparência sobre cobertura e falhas.', status: 'beta' },
  { title: 'Segurança', text: 'Verificação em duas etapas, perfis de acesso, isolamento por escritório no banco de dados e trilha de auditoria encadeada.', status: 'disponivel' },
  { title: 'Publicações, prazos e tarefas', text: 'Caixa de intimações, cálculo determinístico de prazos com memória de cálculo, workflows e agenda.', status: 'disponivel' },
  { title: 'Documentos, contratos e financeiro', text: 'Modelos com variáveis, assinatura eletrônica (ZapSign), honorários, timesheet, cobranças (Asaas) e conciliação.', status: 'beta' },
  { title: 'IA jurídica', text: 'Resumos, sugestão de prazos e minutas — sempre com fonte e aprovação humana.', status: 'planejado' },
];
const STATUS = { disponivel: ['Disponível', 'bg-emerald-50 text-emerald-800'], beta: ['Beta', 'bg-blue-50 text-blue-800'], planejado: ['Planejado', 'bg-slate-100 text-slate-700'] } as const;

export default function Home() {
  return (
    <div className="min-h-screen bg-white">
      <header className="bg-navy text-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
          <span className="text-lg font-semibold tracking-[0.25em]">THEMIS</span>
          <nav aria-label="Conta" className="flex items-center gap-3 text-sm">
            <Link href="/entrar" className="rounded-lg px-3 py-2 hover:bg-white/10">Entrar</Link>
            <Link href="/criar-conta" className="rounded-lg bg-action px-4 py-2 font-medium hover:bg-action-hover">Criar conta</Link>
          </nav>
        </div>
        <main id="conteudo" className="mx-auto max-w-6xl px-6 pb-20 pt-14">
          <p className="text-sm font-medium uppercase tracking-widest text-blue-300">Software jurídico</p>
          <h1 className="mt-3 max-w-3xl text-4xl font-semibold leading-tight sm:text-5xl">A operação do escritório em um só lugar, com segurança e rastreabilidade.</h1>
          <p className="mt-5 max-w-2xl text-lg text-slate-300">Clientes, atendimentos, casos e processos conectados, com controle de acesso por registro e histórico de cada alteração.</p>
          <div className="mt-8 flex gap-3">
            <Link href="/criar-conta" className="rounded-lg bg-action px-5 py-3 font-medium hover:bg-action-hover">Começar agora</Link>
            <a href="#recursos" className="rounded-lg border border-white/30 px-5 py-3 font-medium hover:bg-white/10">Ver recursos</a>
          </div>
        </main>
      </header>
      <section id="recursos" className="mx-auto max-w-6xl px-6 py-16">
        <h2 className="text-2xl font-semibold text-navy">Recursos</h2>
        <p className="mt-1 text-slate-600">Status atual de cada módulo. Integrações dependem de API, autenticação e cobertura de cada fonte.</p>
        <ul className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <li key={f.title} className="rounded-xl border border-slate-200 p-5">
              <div className="flex items-start justify-between gap-2">
                <h3 className="font-semibold text-navy">{f.title}</h3>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${STATUS[f.status][1]}`}>{STATUS[f.status][0]}</span>
              </div>
              <p className="mt-2 text-sm text-slate-600">{f.text}</p>
            </li>
          ))}
        </ul>
      </section>
      <section className="border-t border-slate-200 bg-canvas">
        <div className="mx-auto max-w-6xl px-6 py-12">
          <h2 className="text-2xl font-semibold text-navy">Planos</h2>
          <p className="mt-2 max-w-2xl text-slate-600">Os planos comerciais ainda estão em definição. Durante esta fase, novos escritórios entram em período de avaliação, sem cobrança.</p>
        </div>
      </section>
      <footer className="bg-navy py-6 text-center text-xs text-slate-400">THEMIS · Software jurídico</footer>
    </div>
  );
}
