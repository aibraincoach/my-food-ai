import 'server-only';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
/** Both public representations read the repository reference, never account data. */
export function readAgentGuide(){return readFile(path.join(process.cwd(),'docs/agents.md'),'utf8');}
