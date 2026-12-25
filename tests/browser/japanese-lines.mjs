// A Japanese line ends only where the text allows it: at a phrase mark (zero-width space), a space or a punctuation mark.
export const splitPhrases=(page,selector)=>page.evaluate(selector=>[...document.querySelectorAll(selector)].flatMap(box=>{
 const walk=document.createTreeWalker(box,NodeFilter.SHOW_TEXT),wrong=[];let before='',line=null,said='',part=null;
 for(let node;node=walk.nextNode();){const paragraph=node.parentElement.closest('p,h1,h2,h3,button,div');if(paragraph!==part){part=paragraph;before=said='';line=null;}
  for(let i=0;i<node.data.length;i++){const char=node.data[i],range=document.createRange();range.setStart(node,i);range.setEnd(node,i+1);const at=range.getClientRects()[0];
  if(at?.width){if(line!==null&&at.top>line+8&&!/[\u200b\s、。・]/.test(before))wrong.push(said+'/'+char);line=at.top;}before=char;said+=char;}}
 return wrong;}),selector);
