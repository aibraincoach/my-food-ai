import versions from './schema-versions.json';
import {createSchemaProbe} from './schema';
import {readSchemaFacts} from './schema-store';

export const probeSchema=createSchemaProbe(signal=>readSchemaFacts(versions,signal),versions);
