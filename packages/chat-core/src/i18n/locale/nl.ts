// One language's strings, every area joined (generated with the areas: keep its imports in step). The app loads it
// alone, as a chunk of its own, when this is the interface's language (localeLoad.ts).
import type { Dictionary } from '../types';
import core from '../areas/core/nl';
import shared from '../areas/shared/nl';
import prefs from '../areas/prefs/nl';
import cloud from '../areas/cloud/nl';
import chat from '../areas/chat/nl';
import shell from '../areas/shell/nl';
import main from '../areas/main/nl';

const dict: Dictionary = Object.assign({}, core, shared, prefs, cloud, chat, shell, main);
export default dict;
