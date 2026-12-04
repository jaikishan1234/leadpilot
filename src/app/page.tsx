import { redirect } from "next/navigation";

import { requirePageSession } from "@/server/auth/session";

export default async function Home() {
  await requirePageSession();
  redirect("/campaigns");
}
