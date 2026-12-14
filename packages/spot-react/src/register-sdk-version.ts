import { setUIVersion } from "@orbs-network/spot-ui/internal";
import pkg from "../package.json";

setUIVersion(pkg.version);
