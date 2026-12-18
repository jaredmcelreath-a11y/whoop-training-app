"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { getWearable } from "@/lib/wearable";

export async function disconnectAction(): Promise<void> {
  if (!(await requireSession())) redirect("/login");
  await getWearable().disconnect(getDb());
  redirect("/settings");
}
