// One language's strings, every area joined (generated with the areas: keep its imports in step). The app loads it
// alone, as a chunk of its own, when this is the interface's language (localeLoad.ts).
import type { Dictionary } from '../types';
import core from '../areas/core/fr';
import shared from '../areas/shared/fr';
import prefs from '../areas/prefs/fr';
import cloud from '../areas/cloud/fr';
import chat from '../areas/chat/fr';
import shell from '../areas/shell/fr';
import main from '../areas/main/fr';

const dict: Dictionary = Object.assign({}, core, shared, prefs, cloud, chat, shell, main);
export default dict;
