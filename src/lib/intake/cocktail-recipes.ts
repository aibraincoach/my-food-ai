import type{DeclaredPortion}from'@/lib/nutrition/units';
// Ingredient facts from the cited recipe specifications; checked 2026-12-01.
// Garnishes and ice are excluded. A published count never implies a gram weight.
export const COCKTAIL_RECIPE_VERSION='2026-12-01.2';
export type RecipeIngredient={name:string;amount:number|null;unit:'ml'|'tsp'|'sprig'|'wedge'|'unspecified';zeroKcal?:true;alcoholic?:true};
export type CocktailRecipe={id:string;name:string;ja:string;aliases:readonly string[];source:string;checkedAt:string;ingredients:readonly RecipeIngredient[]};
const SPIRITS=new Set(['Tequila','Triple sec','Gin','Campari','Sweet red vermouth','Dry vermouth','Citron vodka','Cointreau','Vodka','White rum','Prosecco','Bourbon whiskey','Champagne','Cognac','Dry white wine','Crème de cassis','Coffee liqueur','Whisky']);
const ml=(name:string,amount:number):RecipeIngredient=>({name,amount,unit:'ml',...(SPIRITS.has(name)?{alcoholic:true as const}:{})});
const iba=(id:string,name:string,ja:string,aliases:string[],ingredients:RecipeIngredient[]):CocktailRecipe=>({id,name,ja,aliases,source:`https://iba-world.com/iba-cocktail/${id}/`,checkedAt:'2026-12-01',ingredients});
export const COCKTAIL_RECIPES:readonly CocktailRecipe[]=[
 iba('margarita','Margarita','マルガリータ',[],[ml('Tequila',50),ml('Triple sec',20),ml('Lime juice',15)]),
 iba('negroni','Negroni','ネグローニ',[],[ml('Gin',30),ml('Campari',30),ml('Sweet red vermouth',30)]),
 iba('dry-martini','Dry Martini','ドライマティーニ',['martini','ドライ・マティーニ','マティーニ'],[ml('Gin',60),ml('Dry vermouth',10)]),
 iba('cosmopolitan','Cosmopolitan','コスモポリタン',[],[ml('Citron vodka',40),ml('Cointreau',15),ml('Lime juice',15),ml('Cranberry juice',30)]),
 iba('moscow-mule','Moscow Mule','モスコミュール',['モスコー・ミュール'],[ml('Vodka',45),ml('Ginger beer',120),ml('Lime juice',10)]),
 iba('cuba-libre','Cuba Libre','キューバリブレ',['キューバ・リブレ'],[ml('White rum',50),ml('Cola',120),ml('Lime juice',10)]),
 iba('mimosa','Mimosa','ミモザ',["buck’s fizz","buck's fizz"],[ml('Orange juice',75),ml('Prosecco',75)]),
 iba('boulevardier','Boulevardier','ブールヴァルディエ',['ブルバルディエ'],[ml('Bourbon whiskey',45),ml('Campari',30),ml('Sweet red vermouth',30)]),
 iba('french-75','French 75','フレンチ75',['french75','フレンチ・セブンティファイブ','フレンチセブンティファイブ'],[ml('Gin',30),ml('Lemon juice',15),ml('Sugar syrup',15),ml('Champagne',60)]),
 iba('white-lady','White Lady','ホワイトレディ',['ホワイト・レディ'],[ml('Gin',40),ml('Triple sec',30),ml('Lemon juice',20)]),
 iba('sidecar','Sidecar','サイドカー',[],[ml('Cognac',50),ml('Triple sec',20),ml('Lemon juice',20)]),
 iba('kir','Kir','キール',[],[ml('Dry white wine',90),ml('Crème de cassis',10)]),
 iba('black-russian','Black Russian','ブラックルシアン',['ブラック・ルシアン'],[ml('Vodka',50),ml('Coffee liqueur',20)]),
 iba('mojito','Mojito','モヒート',[],[ml('White rum',45),ml('Lime juice',20),{name:'Mint',amount:6,unit:'sprig'},{name:'White cane sugar',amount:2,unit:'tsp'},{name:'Soda water',amount:null,unit:'unspecified',zeroKcal:true}]),
 {id:'whisky-highball',name:'Whisky Highball',ja:'ウイスキーハイボール',aliases:['whiskey highball','highball','ハイボール','ウィスキーハイボール'],source:'https://www.chivas.com/en-my/cocktails/classic-whisky-highball/',checkedAt:'2026-12-01',ingredients:[ml('Whisky',50),ml('Soda water',150)]},
 {id:'gin-and-tonic',name:'Gin and Tonic',ja:'ジントニック',aliases:['gin & tonic','gin tonic','g&t','ジン・トニック'],source:'https://www.bombaysapphire.com/distillery/gin-cocktails/bombay-sapphire-tonic/',checkedAt:'2026-12-01',ingredients:[ml('Gin',50),ml('Tonic water',100),{name:'Lime',amount:1,unit:'wedge'}]},
];
export function normalizeRecipeCaption(text:string):string{
 return text.normalize('NFKC').toLowerCase().replace(/[\u3041-\u3096]/g,c=>String.fromCharCode(c.charCodeAt(0)+0x60)).replace(/\s+/gu,' ').trim();
}
export type CocktailMatch={kind:'recipe';recipe:CocktailRecipe}|{kind:'unknown';name:string};
export function cocktailFromCaption(caption:string|null|undefined,hasPhotos=false):CocktailMatch|null{
 if(!caption)return null;const key=normalizeRecipeCaption(caption);
 const recipe=COCKTAIL_RECIPES.find(r=>[r.name,r.ja,...r.aliases].some(alias=>normalizeRecipeCaption(alias)===key));
 if(recipe)return{kind:'recipe',recipe};
 // Unknown knowledge must never discard foods visible in a photo or a mixed caption.
 if(hasPhotos||key.length>60)return null;
 const foodOrMeal=/\b(?:fruit|shrimp|prawn|seafood|crab|lobster|sauce|sausages?|steak|bread|dinner|lunch|breakfast|meal|salad|and|with|or|plus)\b|フルーツ|シーフード|果物|果実|エビ|海老|サラダ|ソース|ソーセージ|食事|夕食|朝食|昼食|料理|ステーキ|パン|ゴハン|ご飯|ト|ヤ|付き|添え/iu;
 const shortName=/^(?:[\p{L}\p{M}][\p{L}\p{M}'’ -]{0,38}) cocktail$/u.test(key)&&key.split(' ').length<=4;
 const japaneseName=/^[\p{Script=Han}\p{Script=Katakana}ー々の]{1,12}カクテル$/u.test(key);
 if(!foodOrMeal.test(key)&&(shortName||japaneseName))return{kind:'unknown',name:caption.trim().slice(0,120)};
 return null;
}

// USDA public records and original portion pairs checked2026-12-01; no live search selects a recipe reference.
export type CocktailReference={fdcId:number;recordName:string;portion:DeclaredPortion;checkedAt:string;approximation?:string}|{unavailable:string};
export const COCKTAIL_REFERENCES:Readonly<Record<string,CocktailReference>>={
  "Tequila": {
    "fdcId": 2710705,
    "recordName": "Tequila",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 28,
      "description": "1 fl oz (no ice)"
    },
    "checkedAt": "2026-12-01"
  },
  "Gin": {
    "fdcId": 2710702,
    "recordName": "Gin",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 28,
      "description": "1 fl oz (no ice)"
    },
    "checkedAt": "2026-12-01"
  },
  "Vodka": {
    "fdcId": 174818,
    "recordName": "Alcoholic beverage, distilled, vodka, 80 proof",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 27.8,
      "description": "undetermined: fl oz"
    },
    "checkedAt": "2026-12-01"
  },
  "White rum": {
    "fdcId": 174817,
    "recordName": "Alcoholic beverage, distilled, rum, 80 proof",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 27.8,
      "description": "undetermined: fl oz"
    },
    "checkedAt": "2026-12-01"
  },
  "Whisky": {
    "fdcId": 2710700,
    "recordName": "Whiskey",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 28,
      "description": "1 fl oz (no ice)"
    },
    "checkedAt": "2026-12-01"
  },
  "Bourbon whiskey": {
    "fdcId": 2710700,
    "recordName": "Whiskey",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 28,
      "description": "1 fl oz (no ice)"
    },
    "checkedAt": "2026-12-01"
  },
  "Lime juice": {
    "fdcId": 168156,
    "recordName": "Lime juice, raw",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 30.8,
      "description": "undetermined: fl oz"
    },
    "checkedAt": "2026-12-01"
  },
  "Lemon juice": {
    "fdcId": 167747,
    "recordName": "Lemon juice, raw",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 30.5,
      "description": "undetermined: fl oz"
    },
    "checkedAt": "2026-12-01"
  },
  "Cranberry juice": {
    "fdcId": 2709324,
    "recordName": "Cranberry juice, 100%, not a blend",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 31,
      "description": "1 fl oz (no ice)"
    },
    "checkedAt": "2026-12-01"
  },
  "Orange juice": {
    "fdcId": 2709186,
    "recordName": "Orange juice, 100%, NFS",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 31,
      "description": "1 fl oz (no ice)"
    },
    "checkedAt": "2026-12-01"
  },
  "Coffee liqueur": {
    "fdcId": 175097,
    "recordName": "Alcoholic beverage, liqueur, coffee, 53 proof",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 34.8,
      "description": "undetermined: fl oz"
    },
    "checkedAt": "2026-12-01"
  },
  "Dry white wine": {
    "fdcId": 174837,
    "recordName": "Alcoholic beverage, wine, table, white",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 29.4,
      "description": "undetermined: fl oz"
    },
    "checkedAt": "2026-12-01"
  },
  "Tonic water": {
    "fdcId": 171869,
    "recordName": "Beverages, carbonated, tonic water",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 30.5,
      "description": "undetermined: fl oz"
    },
    "checkedAt": "2026-12-01"
  },
  "Soda water": {
    "fdcId": 174842,
    "recordName": "Beverages, carbonated, club soda",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 29.6,
      "description": "undetermined: fl oz"
    },
    "checkedAt": "2026-12-01"
  },
  "White cane sugar": {
    "fdcId": 746784,
    "recordName": "Sugars, granulated",
    "portion": {
      "unit": "tsp",
      "amount": 1,
      "gramWeight": 4,
      "description": "teaspoon"
    },
    "checkedAt": "2026-12-01"
  },
  "Sugar syrup": {
    "fdcId": 2710278,
    "recordName": "Simple syrup",
    "portion": {
      "unit": "tbsp",
      "amount": 1,
      "gramWeight": 20,
      "description": "1 tablespoon"
    },
    "checkedAt": "2026-12-01"
  },
  "Ginger beer": {"unavailable": "No compatible portioned record was established before the public request budget closed."},
  "Cola": {"unavailable": "No compatible portioned record was established before the public request budget closed."},
  "Dry vermouth": {
    "unavailable": "No compatible portioned reference was established in the bounded public USDA check."
  },
  "Sweet red vermouth": {
    "fdcId": 173176,
    "recordName": "Alcoholic beverage, wine, dessert, sweet",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 29.5,
      "description": "undetermined: fl oz"
    },
    "checkedAt": "2026-12-01",
    "approximation": "uses USDA Alcoholic beverage, wine, dessert, sweet; reviewed energy approximation"
  },
  "Campari": {
    "unavailable": "No compatible portioned reference was established in the bounded public USDA check."
  },
  "Mint": {
    "unavailable": "No verified declared sprig weight."
  },
  "Lime": {
    "unavailable": "No verified declared wedge weight; a whole fruit is not a wedge."
  },
  "Triple sec": {
    "fdcId": 2710623,
    "recordName": "Liqueur",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 30,
      "description": "1 fl oz (no ice)"
    },
    "checkedAt": "2026-12-01",
    "approximation": "uses USDA Liqueur; reviewed energy approximation"
  },
  "Cointreau": {
    "fdcId": 2710623,
    "recordName": "Liqueur",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 30,
      "description": "1 fl oz (no ice)"
    },
    "checkedAt": "2026-12-01",
    "approximation": "uses USDA Liqueur; reviewed energy approximation"
  },
  "Crème de cassis": {
    "fdcId": 2710623,
    "recordName": "Liqueur",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 30,
      "description": "1 fl oz (no ice)"
    },
    "checkedAt": "2026-12-01",
    "approximation": "uses USDA Liqueur; reviewed energy approximation"
  },
  "Prosecco": {
    "fdcId": 2710687,
    "recordName": "Wine, sparkling",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 30,
      "description": "1 fl oz"
    },
    "checkedAt": "2026-12-01",
    "approximation": "uses USDA Wine, sparkling; reviewed energy approximation"
  },
  "Champagne": {
    "fdcId": 2710687,
    "recordName": "Wine, sparkling",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 30,
      "description": "1 fl oz"
    },
    "checkedAt": "2026-12-01",
    "approximation": "uses USDA Wine, sparkling; reviewed energy approximation"
  },
  "Citron vodka": {
    "fdcId": 174818,
    "recordName": "Alcoholic beverage, distilled, vodka, 80 proof",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 27.8,
      "description": "undetermined: fl oz"
    },
    "checkedAt": "2026-12-01",
    "approximation": "uses USDA Alcoholic beverage, distilled, vodka, 80 proof; reviewed energy approximation"
  },
  "Cognac": {
    "fdcId": 174815,
    "recordName": "Alcoholic beverage, distilled, all (gin, rum, vodka, whiskey) 80 proof",
    "portion": {
      "unit": "fl oz",
      "amount": 1,
      "gramWeight": 27.8,
      "description": "undetermined: fl oz"
    },
    "checkedAt": "2026-12-01",
    "approximation": "uses USDA Alcoholic beverage, distilled, all (gin, rum, vodka, whiskey) 80 proof; reviewed energy approximation"
  }
};
