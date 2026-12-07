'use client';
import { useParams } from 'next/navigation';
import { ContactForm } from '@/components/contact-form';
import { ErrorBox, Loading, PageHeader, useApi } from '@/components/ui';
export default function Page() {
  const { id } = useParams<{ id: string }>();
  const r = useApi(`/contacts/${id}`);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  return <><PageHeader title={`Editar: ${r.data.contact.name}`} back={{ href: `/contatos/${id}`, label: 'Ficha' }} /><ContactForm initial={r.data.contact} /></>;
}
