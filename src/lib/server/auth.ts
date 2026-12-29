import "server-only";
import { getSupabaseAdmin } from "@/lib/server/supabase";

export class ApiError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
  }
}

export async function authorizeRequest(request: Request) {
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    const partiallyConfigured = !!(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
      || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY);
    if (process.env.NODE_ENV === "production" || partiallyConfigured) {
      throw new ApiError("Supabase URL, anon key, and server-only service-role key are required.", 503);
    }
    return null;
  }

  const token = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) throw new ApiError("Sign in to continue.", 401);
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) throw new ApiError("Your session is invalid or expired. Sign in again.", 401);
  return data.user;
}

export function jsonError(error: unknown) {
  const status = error instanceof ApiError ? error.status : error instanceof Error && error.name === "ZodError" ? 400 : 500;
  const message = error instanceof Error ? error.message : "Unexpected server error.";
  if (status === 500) console.error("API request failed:", error);
  return Response.json({ error: message }, { status });
}
