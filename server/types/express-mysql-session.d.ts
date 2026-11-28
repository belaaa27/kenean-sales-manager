declare module "express-mysql-session" {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function MySQLStoreFactory(sessionModule: any): any;
  export default MySQLStoreFactory;
}
