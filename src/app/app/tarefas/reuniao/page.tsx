import type { Metadata } from "next";
import { MeetingMinutesForm } from "@/components/app/meeting-minutes-form";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Ata de reunião" };

export default function ReuniaoPage() {
  return (
    <>
      <PageHeader title="Ata de reunião" description="Cole a ata ou transcrição: você confere decisões e itens de ação antes de virar tarefa." />
      <Card>
        <CardHeader
          title="Da reunião para as tarefas"
          description="O App Assessor não entra em reuniões nem grava ninguém: só lê o texto que você fornecer. Resumo automático por IA depende da chave do Gemini."
        />
        <CardBody><MeetingMinutesForm /></CardBody>
      </Card>
    </>
  );
}
