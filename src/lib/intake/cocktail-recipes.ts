// Ingredient facts from the cited recipe specifications; checked 2026-12-01.
// Garnishes and ice are excluded. A published count never implies a gram weight.
export const COCKTAIL_RECIPE_VERSION='2026-12-01.1';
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
