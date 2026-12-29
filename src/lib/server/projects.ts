import "server-only";
import { getSupabaseAdmin } from "@/lib/server/supabase";
import type { VideoProject } from "@/lib/types";
import { ApiError } from "@/lib/server/auth";

export async function saveOwnedProject(project: VideoProject, ownerId: string, status = project.status) {
  const supabase = getSupabaseAdmin();
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data: existing, error: lookupError } = await supabase.from("projects")
    .select("owner_id").eq("id", project.id).maybeSingle();
  if (lookupError) throw new Error(`Could not check project ownership: ${lookupError.message}`);
  if (existing && existing.owner_id !== ownerId) throw new ApiError("A project with this ID belongs to another account.", 403);
  const values = {
    owner_id: ownerId,
    title: project.title,
    topic: project.topic,
    language: project.language,
    script: project.script,
    status,
    updated_at: new Date().toISOString(),
    project_data: { ...project, status }
  };
  const result = existing
    ? await supabase.from("projects").update(values).eq("id", project.id).eq("owner_id", ownerId)
    : await supabase.from("projects").insert({ id: project.id, ...values });
  if (result.error) throw new Error(`Could not save project: ${result.error.message}`);
}
