// One language's strings, every area joined (generated with the areas: keep its imports in step). The app loads it
// alone, as a chunk of its own, when this is the interface's language (localeLoad.ts).
import type { Dictionary } from '../types';
import core from '../areas/core/uk';
import shared from '../areas/shared/uk';
import prefs from '../areas/prefs/uk';
import cloud from '../areas/cloud/uk';
import chat from '../areas/chat/uk';
import shell from '../areas/shell/uk';
import main from '../areas/main/uk';

const dict: Dictionary = Object.assign({}, core, shared, prefs, cloud, chat, shell, main);
export default dict;
