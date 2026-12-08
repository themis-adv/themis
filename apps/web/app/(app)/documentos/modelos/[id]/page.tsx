'use client';
import { use } from 'react';
import { TemplateForm } from '@/components/template-form';
export default function Page({ params }: { params: Promise<{ id: string }> }) { return <TemplateForm id={use(params).id} />; }
