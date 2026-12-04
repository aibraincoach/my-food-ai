import * as mealDrinkCorrection from '../../src/lib/intake/meal-drink-correction.ts';
// Hook-free Thread dependencies are real and shared; each harness owns React,
// browser events and data seams. Register a new pure dependency here once.
const modules={'@/lib/intake/meal-drink-correction':mealDrinkCorrection};
export function threadVmRequire(fixtureRequire){
 return name=>Object.hasOwn(modules,name)?modules[name]:fixtureRequire(name);
}
