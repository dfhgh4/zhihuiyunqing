import { AcceptForm } from "./accept-form";

export default async function ParentAcceptPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  return <AcceptForm initialToken={token ?? ""} />;
}
