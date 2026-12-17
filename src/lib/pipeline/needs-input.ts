import {checkWording} from "./wording-check";

const clarificationFallbackQuestion = "What did you eat?";

function allowsClarificationText(text: string): boolean {
  const japaneseScript = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
  return checkWording(text, japaneseScript.test(text.normalize('NFKC')) ? 'ja' : 'en').ok;
}

export type NeedsInput = {question:string;short:"Clarification needed"|"No food found";options:string[];questionFallback?:true};
export function readNeedsInput(value:unknown):NeedsInput|null {
  if(value===null||value===undefined)return null;
  if(typeof value!=="object")throw new Error("Invalid clarification.");
  const v=value as NeedsInput;
  if(typeof v.question!=="string"||!v.question.trim()||v.question.length>1000||!["Clarification needed","No food found"].includes(v.short)||!Array.isArray(v.options)||v.options.length>3||!v.options.every(option=>typeof option==="string"&&option.length>0&&option.length<=200))throw new Error("Invalid clarification.");
  // Questions are stored as model comments too; the same wording rule applies.
  const options = v.options.filter(allowsClarificationText);
  if (!allowsClarificationText(v.question) || (v.questionFallback === true && v.question === clarificationFallbackQuestion)) {
    return {question:clarificationFallbackQuestion, short:v.short, options, questionFallback:true};
  }
  return {question:v.question, short:v.short, options};
}
