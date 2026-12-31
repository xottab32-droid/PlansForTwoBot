// Supabase Edge Function entry point.
import { handleMiniApp } from './handler.ts';
Deno.serve(handleMiniApp);
