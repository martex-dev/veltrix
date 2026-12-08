/** All chart studies: the core set plus the extended library. */
import { STUDIES as CORE, type StudyDef } from './indicators';
import { EXTRA_STUDIES } from './studyLib';

export type { StudyDef } from './indicators';
export const STUDIES: StudyDef[] = [...CORE, ...EXTRA_STUDIES];
export const STUDY_BY_ID = new Map(STUDIES.map((s) => [s.id, s]));
