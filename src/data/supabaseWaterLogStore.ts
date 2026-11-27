import { supabase } from '../lib/supabase'
import { createWaterLogStore, type WaterLogClient, type WaterLogStore } from './waterLogStore'

export function createSupabaseWaterLogStore(): WaterLogStore {
  return createWaterLogStore(supabase as unknown as WaterLogClient)
}
