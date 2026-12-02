function normalize(path:string){return path.split(/[?#]/,1)[0].replace(/\/+$/,"").toLowerCase();}
export function isChassiCoreCustomerPath(path:string){return normalize(path)==="/chassicore";}
export function isChassiCoreAdminPath(path:string){return normalize(path)==="/adm/chassicore";}
export function isChassiCorePath(path:string){return isChassiCoreCustomerPath(path)||isChassiCoreAdminPath(path);}
