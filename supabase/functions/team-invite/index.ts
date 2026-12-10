import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: corsHeaders });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const authorization = req.headers.get("Authorization") || "";
    const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authorization } } });
    const admin = createClient(supabaseUrl, serviceRoleKey);

    const { data: auth, error: authError } = await userClient.auth.getUser();
    if (authError || !auth.user) return new Response(JSON.stringify({ error: "No autorizado" }), { status: 401, headers: corsHeaders });

    const body = await req.json();
    const restaurantId = String(body.restaurant_id || "");
    const email = String(body.email || "").trim().toLower();
    const role = String(body.role || "");
    const name = String(body.name || "").trim() || null;
    if (!restaurantId || !email || !["admin", "staff", "kitchen"].includes(role)) {
      return new Response(JSON.stringify({ error: "Datos de invitación inválidos" }), { status: 400, headers: corsHeaders });
    }

    const { data: membership, error: membershipError } = await admin
      .from("memberships").select("role").eq("restaurant_id", restaurantId).eq("user_id", auth.user.id).maybeSingle();
    if (membershipError || membership?.role !== "owner") {
      return new Response(JSON.stringify({ error: "Solo el dueño puede invitar personas" }), { status: 403, headers: corsHeaders });
    }

    let invitedUserId: string | null = null;
    const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
      data: name ? { full_name: name } : {},
      redirectTo: `${supabaseUrl.replace("/supabase.co", "")}/admin/perfil/`
    });
    if (!inviteError && invited.user) invitedUserId = invited.user.id;

    if (!invitedUserId) {
      let page = 1;
      while (page <= 10 && !invitedUserId) {
        const { data: users } = await admin.auth.admin.listUsers({ page, perPage: 100 });
        invitedUserId = users?.users.find((user) => String(user.email || "").toLower() === email)?.id || null;
        if (!users?.users.length) break;
        page++;
      }
    }

    if (!invitedUserId) {
      return new Response(JSON.stringify({ error: inviteError?.message || "No se pudo crear la invitación" }), { status: 400, headers: corsHeaders });
    }

    const { error: insertError } = await admin.from("memberships").upsert({
      restaurant_id: restaurantId,
      user_id: invitedUserId,
      role,
      name
    }, { onConflict: "restaurant_id,user_id" });
    if (insertError) return new Response(JSON.stringify({ error: insertError.message }), { status: 400, headers: corsHeaders });
    return new Response(JSON.stringify({ user_id: invitedUserId }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (error) {
    return new Response(JSON.stringify({ error: error instanceof Error ? error.message : "Error inesperado" }), { status: 500, headers: corsHeaders });
  }
});
