// One language's strings, every area joined (generated with the areas: keep its imports in step). The app loads it
// alone, as a chunk of its own, when this is the interface's language (localeLoad.ts).
import type { Dictionary } from '../types';
import core from '../areas/core/es';
import shared from '../areas/shared/es';
import prefs from '../areas/prefs/es';
import cloud from '../areas/cloud/es';
import chat from '../areas/chat/es';
import shell from '../areas/shell/es';
import main from '../areas/main/es';

const dict: Dictionary = Object.assign({}, core, shared, prefs, cloud, chat, shell, main);
export default dict;
