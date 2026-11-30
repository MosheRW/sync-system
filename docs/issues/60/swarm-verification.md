# Swarm verification: #60

Checks behind the Swarm guidance in
[`docs/operator-guide.md`](../../operator-guide.md) ("Passing secrets to the
container" and "Deployment security"). Plan:
[`architecture.md`](architecture.md) section 6; required controls:
[`security.md`](security.md).

- Date: 2026-11-29, by the engineer (Git Bash on a Windows host).
- Host: Docker Desktop, client and engine **29.2.0**, linux/amd64, kernel
  6.12.67-linuxkit.
- Nodes: two `docker:29.2.0-dind` containers (`a60v-node1` manager,
  `a60v-node2` worker), client and engine **29.2.0** on both, plus a third
  `docker:29.2.0-dind` container `a60v-client` used only as an outside
  client. All three on a throwaway bridge network `a60v-net`
  (node1 `172.19.0.2`, node2 `172.19.0.3`, client `172.19.0.4`).
- Stand-in services: `nginxinc/nginx-unprivileged:1.30.6-alpine` (the
  proxy image of `compose.multi.yaml`, uid 101, listens on 8080). The
  claims are about Docker networking and secret mounts, not the server.
- The stand-in secret `s1` was created from random bytes on node1
  (`head -c 24 /dev/urandom | base64 | docker secret create s1 -`); its value
  was never printed.

## Setup

```sh
docker network create a60v-net
for n in 1 2; do docker run -d --privileged --name a60v-node$n \
  --hostname a60v-node$n --network a60v-net -e DOCKER_TLS_CERTDIR= \
  docker:29.2.0-dind; done
docker run -d --privileged --name a60v-client --hostname a60v-client \
  --network a60v-net -e DOCKER_TLS_CERTDIR= docker:29.2.0-dind
docker exec a60v-node1 docker swarm init --advertise-addr 172.19.0.2
docker exec a60v-node2 docker swarm join --token <worker-token> 172.19.0.2:2377
docker exec a60v-node1 docker node update --label-add sync-proxy=true a60v-node1
docker exec a60v-node1 apk add -q tcpdump iproute2   # same on node2
```

```text
$ docker exec a60v-node1 docker version --format 'client={{.Client.Version}} engine={{.Server.Version}}'
client=29.2.0 engine=29.2.0          # node2: the same
$ docker exec a60v-node1 docker node ls --format '{{.Hostname}} {{.Status}} {{.ManagerStatus}}'
a60v-node1 Ready Leader
a60v-node2 Ready
```

## Stack files

`nginx.conf` (Swarm config `proxyconf3` of stack `t`):

```nginx
server {
  listen 8080;
  location / { return 200 "$remote_addr\n"; }
  # return runs before allow/deny (rewrite phase), so proxy the allow-listed path
  location = /health { allow 10.0.0.0/8; deny all; proxy_pass http://backend:8080/; }
}
```

The first deploy used `return 200 "ok\n";` inside `/health` (as in the
plan) and got `200 OK` on every port: `return` is handled in nginx's rewrite
phase, before `allow`/`deny` are checked, so it is not a valid test of an
allow-list. The config was switched to `proxy_pass` (like the guide's
example) and the stack redeployed; all N1 results below are from that
config.

Stack `t` (encrypted default network):

```yaml
services:
  backend:
    image: nginxinc/nginx-unprivileged:1.30.6-alpine
    deploy:
      placement:
        constraints: [node.hostname == a60v-node2]
  proxy:
    image: nginxinc/nginx-unprivileged:1.30.6-alpine
    ports:
      - target: 8080
        published: 8081
        protocol: tcp
        mode: ingress
      - target: 8080
        published: 8082
        protocol: tcp
        mode: host
    configs:
      - source: proxyconf3
        target: /etc/nginx/conf.d/default.conf
    secrets:
      - source: s1
        target: s1
        uid: '1000'
        gid: '1000'
        mode: 0400
    deploy:
      placement:
        constraints: [node.labels.sync-proxy == true]
  plainsecret:
    image: nginxinc/nginx-unprivileged:1.30.6-alpine
    secrets:
      - s1
    deploy:
      placement:
        constraints: [node.labels.sync-proxy == true]
configs:
  proxyconf3:
    file: ./nginx.conf
secrets:
  s1:
    external: true
networks:
  default:
    driver: overlay
    driver_opts:
      encrypted: 'true'
```

Stack `u` (control: default network without `driver_opts`):

```yaml
services:
  backend: # on node2
    image: nginxinc/nginx-unprivileged:1.30.6-alpine
    deploy:
      placement:
        constraints: [node.hostname == a60v-node2]
  sameback: # on node1, for the same-node test
    image: nginxinc/nginx-unprivileged:1.30.6-alpine
    deploy:
      placement:
        constraints: [node.hostname == a60v-node1]
  client: # on node1, runs the requests
    image: nginxinc/nginx-unprivileged:1.30.6-alpine
    deploy:
      placement:
        constraints: [node.hostname == a60v-node1]
```

```text
$ docker service ps --format '{{.Name}} {{.Node}}' t_proxy t_backend t_plainsecret u_backend u_sameback u_client
t_backend.1 a60v-node2
t_plainsecret.1 a60v-node1
t_proxy.1 a60v-node1
u_backend.1 a60v-node2
u_client.1 a60v-node1
u_sameback.1 a60v-node1
```

## A5: overlay encryption

Network options:

```text
$ docker network inspect t_default --format '{{.Name}} {{json .Options}} {{range .IPAM.Config}}{{.Subnet}}{{end}}'
t_default {"com.docker.network.driver.overlay.vxlanid_list":"4097","encrypted":"true"} 10.0.1.0/24
$ docker network inspect u_default ...
u_default {"com.docker.network.driver.overlay.vxlanid_list":"4098"} 10.0.2.0/24
$ docker network inspect ingress ...
ingress {"com.docker.network.driver.overlay.vxlanid_list":"4096"} 10.0.0.0/24
```

The routing mesh's `ingress` network is not encrypted, and its subnet is
`10.0.0.0/24`.

IPsec state:

```text
$ docker exec a60v-node1 ip xfrm state | grep -c 'proto esp'
4                                    # node2: 4
$ docker exec a60v-node1 ip xfrm state | grep 'proto esp'
	proto esp spi 0x6e1bebd3 reqid 13681891 mode transport
	...
```

Capture method, the same for the three tests: a 15 s
`tcpdump -i eth0 -nn -w /tmp/<name>.pcap 'esp or udp port 4789'` on node1
while a task on node1 runs
`wget -qO- http://<backend>:8080/?marker=PLAINTEXTMARKER60` three times;
then `tcpdump -r` counts ESP packets, VXLAN packets, and lines of `-A`
output containing the marker.

| Test | Request | ESP | VXLAN | Marker |
| --- | --- | --- | --- | --- |
| Encrypted (`t`) | `t_proxy` (node1) to `backend` (node2) | 22 | 0 | 0 |
| Control (`u`) | `u_client` (node1) to `backend` (node2) | 0 | 50 | 4 |
| Same node (`u`) | `u_client` (node1) to `sameback` (node1) | 0 | 0 | 0 |

```text
$ tcpdump -r /tmp/enc.pcap -nn | head -2
IP 172.19.0.2 > 172.19.0.3: ESP(spi=0xf6963558,seq=0x1), length 116
IP 172.19.0.3 > 172.19.0.2: ESP(spi=0x400b4760,seq=0x1), length 116
$ tcpdump -r /tmp/enc.pcap -nn -v | grep -m1 -o 'proto ESP ([0-9]*)'
proto ESP (50)
$ tcpdump -r /tmp/plain.pcap -nn | head -2
IP 172.19.0.2.45335 > 172.19.0.3.4789: VXLAN, flags [I] (0x08), vni 4098
IP 10.0.2.7.46448 > 10.0.2.3.8080: Flags [S], ...
$ tcpdump -r /tmp/same.pcap -nn | wc -l
0
```

So: on the encrypted network, cross-node traffic is IP protocol 50 (ESP)
and the HTTP payload is not visible; without the option it is VXLAN on UDP
4789 with the payload in clear; between two tasks on the same node no
ESP or VXLAN packet leaves the node's interface (the requests succeeded).
The capture filter was `esp or udp port 4789`, so this check shows only
that no overlay traffic (encrypted or not) left node1; other traffic on
the interface was not captured.

### M2: adding `encrypted` to an existing stack

Stack `m`, first deployed without `driver_opts` (`m1.yaml`), then the same
service with the encrypted default network (`m2.yaml`, the `networks:`
block of stack `t`):

```text
$ docker stack deploy -c m1.yaml m
Creating network m_default
Creating service m_app
$ docker network inspect m_default --format '{{.ID}} {{json .Options}}'
556ej9qtk36vcjde5lk0hcarn {"com.docker.network.driver.overlay.vxlanid_list":"4099"}
$ docker stack deploy -c m2.yaml m ; echo exit=$?
Updating service m_app (id: ...)
exit=0
$ docker network inspect m_default --format '{{.ID}} {{json .Options}}'
556ej9qtk36vcjde5lk0hcarn {"com.docker.network.driver.overlay.vxlanid_list":"4099"}
$ docker stack rm m                  # waited until m_default was gone
$ docker stack deploy -c m2.yaml m
Creating network m_default
Creating service m_app
$ docker network inspect m_default --format '{{.ID}} {{json .Options}}'
xj4nzvzuji1akglucs8g896bv {"com.docker.network.driver.overlay.vxlanid_list":"4100","encrypted":"true"}
```

Redeploying with the option added succeeds without a warning and leaves the
existing network unencrypted. Only removing the stack (so the network is
deleted) and deploying again creates an encrypted network.

## N1: client addresses

From node2 and from `a60v-client` (an outside container), to node1's
address. 8081 is published through the routing mesh (`mode: ingress`), 8082
with `mode: host`. `/health` allows `10.0.0.0/8` only.

```text
a60v-node2  -> :8081 / = 10.0.0.2    /health = HTTP/1.1 200 OK
a60v-node2  -> :8082 / = 172.19.0.3  /health = HTTP/1.1 403 Forbidden
a60v-client -> :8081 / = 10.0.0.2    /health = HTTP/1.1 200 OK
a60v-client -> :8082 / = 172.19.0.4  /health = HTTP/1.1 403 Forbidden
```

Through the mesh both clients appear as the same `ingress` address
(`10.0.0.2`), which the `10.0.0.0/8` allow-list admits. With `mode: host`
nginx sees each client's own address and the allow-list denies them. That
`limit_conn` keyed on `$binary_remote_addr` would count all mesh clients as
one follows from the same `$remote_addr`; it was not load-tested.

Listeners (`ss -ltn`, filtered to the test ports):

```text
node1 (runs the proxy task)
LISTEN 0 4096   0.0.0.0:8082  0.0.0.0:*
LISTEN 0 4096         *:8081        *:*
LISTEN 0 4096      [::]:8082     [::]:*
node2 (no proxy task)
LISTEN 0 4096         *:8081        *:*
$ docker exec a60v-node2 wget -qO- -T 3 http://172.19.0.3:8082/
wget: can't connect to remote host (172.19.0.3): Connection refused
$ docker exec a60v-node2 wget -qO- -T 3 http://172.19.0.3:8081/
10.0.0.3
$ docker service inspect t_proxy --format '{{json .Endpoint.Ports}}'
[{"Protocol":"tcp","TargetPort":8080,"PublishedPort":8081,"PublishMode":"ingress"},
 {"Protocol":"tcp","TargetPort":8080,"PublishedPort":8082,"PublishMode":"host"}]
```

The host-mode port listens on every interface (`0.0.0.0` and `[::]`) of the
node running the task and is not open on the other node; the mesh port is
open on every node.

`host_ip` in the long syntax (`hostip.yaml`: `target: 8080`,
`published: 8083`, `host_ip: 127.0.0.1`, `mode: host`):

```text
$ docker stack deploy -c hostip.yaml h ; echo exit=$?
services.web.ports.0 Additional property host_ip is not allowed
exit=1
```

## Secret owner and mode

```text
$ docker exec <t_proxy task> ls -ln /run/secrets/          # long syntax
-r--------    1 1000     1000            33 Nov 29 16:46 s1
$ docker exec <t_plainsecret task> ls -ln /run/secrets/    # short syntax (default)
-r--r--r--    1 0        0               33 Nov 29 16:46 s1
$ docker exec <t_proxy task> grep /run/secrets /proc/mounts
tmpfs /run/secrets/s1 tmpfs ro,relatime 0 0
$ docker exec <task> sh -c 'cat /run/secrets/s1 >/dev/null 2>&1 && echo readable || echo denied'
denied        # t_proxy, as uid 101 (long syntax, owner 1000, 0400)
readable      # t_plainsecret, as uid 101 (default, root 0444)
```

The default mount is root-owned 0444 on a tmpfs, readable by every user in
the container. With `uid: '1000'`, `gid: '1000'`, `mode: 0400` (octal,
leading zero) only uid 1000 can read it.

## Not verified locally

- Encrypted overlays on Windows nodes (Docker's documentation says they are
  not supported).
- The CPU and throughput cost of IPsec.
- Real firewalls between hosts: the run only shows that encrypted traffic
  is ESP (IP protocol 50), so it must be allowed between the nodes. The
  `DOCKER-USER` / ufw interaction of published ports is Docker's documented
  behaviour, not tested here.
- That Swarm's management (control-plane) traffic is encrypted: Docker's
  documentation; not captured.
- `limit_conn` behaviour under load, and PROXY protocol / `real_ip` behind
  an outer load balancer.

## Cleanup

```text
$ docker rm -f -v a60v-node1 a60v-node2 a60v-client
a60v-node1
a60v-node2
a60v-client
$ docker network rm a60v-net
a60v-net
$ docker ps -a --filter name=a60v- ; docker network ls --filter name=a60v-
CONTAINER ID   IMAGE     COMMAND   CREATED   STATUS    PORTS     NAMES
NETWORK ID   NAME      DRIVER    SCOPE
```

`-v` removed the nodes' anonymous `/var/lib/docker` volumes, with all Swarm
state, stacks, the secret and the `nginx-unprivileged` image pulled inside
the nodes. The `docker:29.2.0-dind` image was already on the host and was
kept. No `volume prune` or `system prune` was run.
