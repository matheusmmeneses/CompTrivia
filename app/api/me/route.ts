import type { MeResponse } from "@/lib/account";
import { editionFor } from "@/lib/daily";
import { currentUserId, toPublic, Users } from "@/lib/server/auth";
import { isGoogleEnabled } from "@/lib/server/google";
import { json } from "@/lib/server/http";
import { Social } from "@/lib/server/social";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET -> signed-in user with records, or {user: null}. */
export function GET(request: Request) {
  const id = currentUserId(request);
  const user = id ? new Users().byId(id) : null;
  const body: MeResponse = {
    user: user ? toPublic(user) : null,
    records: user ? new Social().records(user.id, editionFor(new Date())) : null,
    googleEnabled: isGoogleEnabled(),
  };
  return json(body);
}
