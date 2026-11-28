# Literature Online (Phase 2)

## How to Launch Online (Bolt.new or Vercel + Supabase)
1. **Create a free Supabase project** at https://supabase.com and enable **Anonymous Sign-Ins** under *Authentication -> Providers -> Anonymous*.
2. **Run the database setup**: Open *SQL Editor* in Supabase and run `supabase/migrations/001_literature_online_schema.sql`.
3. **Add your keys**: Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `.env` (or connect Supabase in Bolt.new).
4. **Publish**: Run `npm install && npm run build` (or click Publish in Bolt.new).
