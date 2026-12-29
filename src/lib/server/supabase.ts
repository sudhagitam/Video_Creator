import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let adminClient: SupabaseClient | null = null;
export interface StoredAsset {
  path: string;
  url: string;
}

export function getSupabaseAdmin() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  adminClient ??= createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  return adminClient;
}

export async function uploadAsset(path: string, content: Buffer, contentType: string) {
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    if (process.env.NODE_ENV === "production") throw new Error("Supabase Storage must be configured for production asset persistence.");
    return null;
  }
  const { data, error } = await supabase.storage.from("video-assets").upload(path, content, {
    contentType,
    upsert: true
  });
  if (error) throw new Error(`Could not save generated asset: ${error.message}`);
  const { data: signed, error: signedError } = await supabase.storage
    .from("video-assets")
    .createSignedUrl(data.path, 60 * 60 * 24 * 7);
  if (signedError) throw new Error(`Could not create asset URL: ${signedError.message}`);
  return { path: data.path, url: signed.signedUrl };
}

export async function signAsset(path: string) {
  const supabase = getSupabaseAdmin();
  if (!supabase) throw new Error("Supabase Storage is not configured.");
  const { data, error } = await supabase.storage.from("video-assets").createSignedUrl(path, 60 * 60 * 24 * 7);
  if (error) throw new Error(`Could not create asset URL: ${error.message}`);
  return data.signedUrl;
}
