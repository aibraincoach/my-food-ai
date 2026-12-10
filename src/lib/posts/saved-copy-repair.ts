import {DRINK_TILES,TILE_SIZES} from '@/lib/intake/intake';
import {TEA_REFERENCES} from '@/lib/intake/tea-references';
import {parseDrinkInput,type DrinkInput} from '@/lib/intake/post-drink';

export function savedTileInput(value:unknown):DrinkInput|null{
 if(!value||typeof value!=='object')return null;
 const row=value as {label?:unknown;ml?:unknown};
 if(typeof row.label!=='string'||typeof row.ml!=='number'||!Number.isInteger(row.ml))return null;
 for(let tile=0;tile<DRINK_TILES.length;tile++){
  if(!TILE_SIZES[tile].some(size=>size.ml===row.ml))continue;
  const variants=DRINK_TILES[tile].id==='tea-black'?Object.keys(TEA_REFERENCES):[undefined];
  for(const tea_id of variants){const input=parseDrinkInput({tile,ml:row.ml,...(tea_id?{tea_id}:{})});
   if(input&&(input.label===row.label||DRINK_TILES[tile].id==='tea-black'&&tea_id==='tea-black'&&row.label===`Tea, ${TILE_SIZES[tile].find(size=>size.ml===row.ml)!.word}`))return input;
  }
 }
 return null;
}
