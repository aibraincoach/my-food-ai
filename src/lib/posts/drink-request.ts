import type {TeaId} from '@/lib/intake/tea-references';
export interface TileDrinkRequest { tile:number; tea_id?:TeaId; ml:number; eaten_at:string; time_zone:string }
