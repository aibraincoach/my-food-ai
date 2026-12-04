import {readAgentGuide} from '@/lib/agents/guide';
export async function GET(){return new Response(await readAgentGuide(),{headers:{'Content-Type':'text/markdown; charset=utf-8','Cache-Control':'public, max-age=300'}});}
