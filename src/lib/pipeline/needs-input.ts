export type NeedsInput = {question:string;short:"Clarification needed"|"No food found";options:string[]};
// The model wrote a question that cannot be shown. Asked again, it usually writes a good one, so the job retries.
const invalid=()=>Object.assign(new Error("Invalid clarification."),{status:500});
export function readNeedsInput(value:unknown):NeedsInput|null {
  if(value===null||value===undefined)return null;
  if(typeof value!=="object")throw invalid();
  const v=value as NeedsInput;
  if(typeof v.question!=="string"||!v.question.trim()||v.question.length>1000||!["Clarification needed","No food found"].includes(v.short)||!Array.isArray(v.options)||v.options.length>3||!v.options.every(option=>typeof option==="string"&&option.length>0&&option.length<=200))throw invalid();
  // Questions are stored as model comments too; the same wording rule applies.
  return {question:checkWording(v.question,'en').ok?v.question:"What did you eat?",short:v.short,
    options:v.options.filter(option=>checkWording(option,'en').ok)};
}
import {checkWording} from "./wording-check";
