// One language's strings, every area joined (generated with the areas: keep its imports in step). The app loads it
// alone, as a chunk of its own, when this is the interface's language (localeLoad.ts).
import type { Dictionary } from '../types';
import core from '../areas/core/vi';
import shared from '../areas/shared/vi';
import prefs from '../areas/prefs/vi';
import cloud from '../areas/cloud/vi';
import chat from '../areas/chat/vi';
import shell from '../areas/shell/vi';
import main from '../areas/main/vi';

const dict: Dictionary = Object.assign({}, core, shared, prefs, cloud, chat, shell, main);
export default dict;
