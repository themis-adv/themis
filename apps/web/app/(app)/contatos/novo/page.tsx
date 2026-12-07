'use client';
import { ContactForm } from '@/components/contact-form';
import { PageHeader } from '@/components/ui';
export default function Page() { return <><PageHeader title="Novo contato" back={{ href: '/contatos', label: 'Contatos' }} /><ContactForm /></>; }
