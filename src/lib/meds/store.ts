import type { SupabaseClient } from '@supabase/supabase-js';
import { localDate, localDateStart, shiftDate } from '@/lib/search/dates';
import { medEntryRow, recentNames, sortMedEntries, type MedEntry, type MedInput } from './meds';

// One owner-only table, not a post: no feed, Discover, profile, share-link,
// statistics or /mcp list_meals reader touches it. Not in the #1807 read_table list.
const TABLE = 'meds_vitamins';
const PAGE = 200;

export async function readMedEntries(supabase: SupabaseClient, userId: string, from: string, through: string, zone: string): Promise<Map<string, MedEntry[]>> {
  const lower = localDateStart(from, zone), upper = localDateStart(shiftDate(through, 1), zone);
  const groups = new Map<string, MedEntry[]>();
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase.from(TABLE).select('id,name,amount,unit,taken_at')
      .eq('user_id', userId).gte('taken_at', lower).lt('taken_at', upper)
      .order('taken_at', { ascending: true }).order('id', { ascending: true }).range(offset, offset + PAGE - 1);
    if (error) throw new Error('Meds & vitamins entries could not be loaded.');
    for (const row of data ?? []) {
      const date = localDate(new Date(row.taken_at), zone);
      if (date < from || date > through) continue;
      const list = groups.get(date) ?? [];
      list.push(medEntryRow(row));
      groups.set(date, list);
    }
    if ((data?.length ?? 0) < PAGE) break;
  }
  for (const [date, list] of groups) groups.set(date, sortMedEntries(list));
  return groups;
}

export async function readMonthMedCounts(supabase: SupabaseClient, userId: string, zone: string, month: string): Promise<Map<string, number>> {
  const from = `${month}-01`;
  const lastDay = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const lower = localDateStart(from, zone), upper = localDateStart(shiftDate(lastDay, 1), zone);
  const counts = new Map<string, number>();
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.from(TABLE).select('taken_at')
      .eq('user_id', userId).gte('taken_at', lower).lt('taken_at', upper)
      .order('taken_at', { ascending: true }).order('id', { ascending: true }).range(offset, offset + 999);
    if (error) throw new Error('Meds & vitamins entries could not be loaded.');
    for (const row of data ?? []) {
      const date = localDate(new Date(row.taken_at), zone);
      if (date < from || date > lastDay) continue;
      counts.set(date, (counts.get(date) ?? 0) + 1);
    }
    if ((data?.length ?? 0) < 1000) break;
  }
  return counts;
}

export async function readRecentMedNames(supabase: SupabaseClient, userId: string, limit = 8): Promise<string[]> {
  const names: string[] = [];
  for (let offset = 0; offset < 5000; offset += PAGE) {
    const { data, error } = await supabase.from(TABLE).select('name')
      .eq('user_id', userId).order('taken_at', { ascending: false }).order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(offset, offset + PAGE - 1);
    if (error) throw new Error('Recent Meds & vitamins names could not be loaded.');
    names.push(...recentNames(data ?? [], limit).filter(name => !names.includes(name)));
    if (names.length >= limit || (data?.length ?? 0) < PAGE) break;
  }
  return names.slice(0, limit);
}

export async function insertMedEntry(supabase: SupabaseClient, userId: string, input: MedInput): Promise<MedEntry> {
  const { data, error } = await supabase.from(TABLE).insert({ user_id: userId, ...input })
    .select('id,name,amount,unit,taken_at').single();
  if (error || !data) throw error ?? new Error('Meds & vitamins entry could not be saved.');
  return medEntryRow(data);
}

export async function updateMedEntry(supabase: SupabaseClient, userId: string, id: string, input: MedInput): Promise<MedEntry | null> {
  const { data, error } = await supabase.from(TABLE).update(input)
    .eq('id', id).eq('user_id', userId).select('id,name,amount,unit,taken_at').maybeSingle();
  if (error) throw error;
  return data ? medEntryRow(data) : null;
}

export async function deleteMedEntry(supabase: SupabaseClient, userId: string, id: string): Promise<boolean> {
  const { data, error } = await supabase.from(TABLE).delete().eq('id', id).eq('user_id', userId).select('id');
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}
