import request from "@/utils/request";

export function authorize(tenantKey, baseUserId) {
  return request({
    url: "/auth",
    method: "post",
    data: { tenantKey, baseUserId },
  });
}

export function getProfile() {
  return request({
    url: "/users/me",
    method: "get",
  });
}

export function getCredits() {
  return request({
    url: "/credits",
    method: "get",
  });
}
