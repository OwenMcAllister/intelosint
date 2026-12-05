export { updateSession as proxy } from "./app/lib/supabase/proxy";
export const config = {
  matcher: ["/((?!_next/static|_next/image|_next/webpack-hmr|favicon.ico).*)"],
};
