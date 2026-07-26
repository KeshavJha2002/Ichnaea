import http from "node:http";

import { routeRequest } from "../routes";

export function createServer(): http.Server {
  return http.createServer((request, response) => {
    void routeRequest(request, response);
  });
}
