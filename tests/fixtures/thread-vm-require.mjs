import * as commentMessage from '../../src/lib/posts/comment-message.ts';
import * as gapNames from '../../src/lib/nutrition/gap-names.ts';
import * as brand from '../../src/lib/brand.ts';
import * as appName from '../../src/lib/nutrition/app-name.ts';
import * as wineCorrection from '../../src/lib/intake/wine-correction.ts';
import * as mealDrinkCorrection from '../../src/lib/intake/meal-drink-correction.ts';
// Hook-free Thread dependencies are real and shared; each harness owns React,
// browser events and data seams. Register a new pure dependency here once.
const modules={'@/lib/posts/comment-message':commentMessage,'@/lib/nutrition/gap-names':gapNames,'@/lib/nutrition/app-name':appName,'@/lib/intake/meal-drink-correction':mealDrinkCorrection,'@/lib/intake/wine-correction':wineCorrection};
export function threadVmRequire(fixtureRequire){
 return name=>name==='@/lib/brand'?brand:Object.hasOwn(modules,name)?modules[name]:fixtureRequire(name);
}
