import { createServer } from "./http/createServer";

const server = createServer();
const port = Number(process.env.PORT ?? 3000);

server.listen(port, () => {
  console.log(`server listening on :${port}`);
});
