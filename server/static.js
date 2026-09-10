const db = require('./db');

const fill = (x) => {
  x = x.toString();
  return x.length > 1 ? x : '0' + x;
}

exports.briefFormat = (now) => {
  return now.getFullYear() + '-' + fill(now.getMonth() + 1) + '-' + fill(now.getDate());
}

exports.Format = (now) => {
  return now.getFullYear() + '-' + fill(now.getMonth() + 1) + '-' + fill(now.getDate()) + ' ' + fill(now.getHours()) + ':' + fill(now.getMinutes()) + ':' + fill(now.getSeconds());
}

const IP2Region = require('ip2region').default;
const query = new IP2Region();
exports.ip2loc = (ip) => {
  const res = query.search(ip);
  for (const i in res) {
    if (res[i] === "0") res[i] = "";
  }
  if (res.country === "中国") res.country = "";
  else if (res.country) res.country += " ";
  if (res.province === res.city || `${res.province}市` === res.city) res.province = "";
  const cityResult = res.country + res.province + res.city;
  if (!cityResult) return 'unknown iploc';
  if (res.isp && cityResult !== res.isp) return `${cityResult} ${res.isp}`;
  return cityResult;
}

exports.msFormat = (ms) => {
  let second = ms / 1000;
  if (second > 86400)  // > 1 day
    return `${Math.floor(second / 86400)} 天前`;
  else if (second > 3600)
    return `${Math.floor(second / 3600)} 小时前`;
  else if (second > 60)
    return `${Math.floor(second / 60)} 分钟前`;
  else
    return `${Math.floor(second)} 秒前`;
}

exports.kbFormat = (memory) => {
  if (memory >= 1024)
    memory = Math.round(memory / 1024 * 100) / 100 + ' MB';
  else memory += ' KB';
  return memory;
}

exports.bFormat = (memory) => {
  if (memory >= 1024 * 1024)
    memory = Math.round(memory / 1024 / 1024 * 100) / 100 + ' MB';
  else if (memory >= 1024)
    memory = Math.round(memory / 1024 * 100) / 100 + ' KB';
  else memory += ' B';
  return memory;
}

exports.eventList = [
  'user.login',
  'user.loginFail.wrongPassword',
  'user.loginFail.userBlocked',
  'user.logout',
  'user.updateProfile',
  'auth.changePassword',
  'auth.changeEmail',
  'auth.revokeSession',
  'auth.revokeAllSessions',
  'auth.sendEmailVerifyCode',
  'problem.delAllCases',
  'problem.updateCase',
  'problem.downloadCase',
  'problem.updateConfig',
  'problem.updateSamples',
  'problem.setPublic',
  'problem.setHidden',
  'problem.delete',
  'problem.setType',
  'problem.saveChecker',
  'problem.saveJudgeProfile',
  'problem.saveAsset',
  'problem.renameAsset',
  'problem.downloadAsset',
  'problem.deleteAsset',
  'problem.uploadData',
  'auth.setUserRoles',
  'auth.grantUserPermission',
  'auth.revokeUserPermission',
  'auth.createRole',
  'auth.updateRole',
  'auth.deleteRole',
  'auth.sendPasswordResetCode',
  'auth.resetPasswordByEmail',
  'auth.sendLoginEmailCode',
  'problem.downloadAnswerInputs',
  'problemTag.create',
  'problemTag.update',
  'problemTag.delete',
  'group.create',
  'group.rename',
  'group.delete',
  'group.addMember',
  'group.removeMember',
  'group.grantAdmin',
  'group.revokeAdmin',
  'group.grantPermission',
  'group.revokePermission',
  'migration.export',
  'migration.import',
  'admin.updateUserInfo',
  'discussion.setPublic',
  'discussion.setHidden',
  'discussion.setReplyPublic',
  'discussion.setReplyHidden',
  'discussion.setPermissions',
  'problem.aiGenerate',
  'problem.aiSaveStd',
  'problem.aiSaveSolution',
  'problem.aiSaveData',
  'problem.aiSaveJudge',
  'security.rateLimit.abuse',
  'security.loginBackoff',
  'problem.export',
  'problem.import',
  // 个人题库（追加只能在末尾：eventList 的下标就是 userAudit.event 存的 ID）
  'problem.personal.create',
  'problem.promotion.submit',
  'problem.promotion.cancel',
  'problem.promotion.approve',
  'problem.promotion.reject',
];

exports.eventExp = [
  '用户登录',
  '登录失败 - 密码错误',
  '登录失败 - 用户封禁',
  '退出登录',
  '更新个人信息',
  '修改密码',
  '修改邮箱',
  '下线会话',
  '下线除当前对话外所有对话',
  '发送邮箱验证码',
  '删除所有测试数据',
  '修改测试数据',
  '下载测试数据',
  '修改题目配置',
  '更新题目样例',
  '公开题目',
  '隐藏题目',
  '删除题目',
  '设置题目类型',
  '保存 SPJ checker',
  '保存评测流程',
  '保存评测资产',
  '重命名评测资产',
  '下载评测资产',
  '删除评测资产',
  '上传测试数据',
  '设置用户角色',
  '授予用户权限',
  '撤销用户权限',
  '创建角色',
  '更新角色',
  '删除角色',
  '发送找回密码验证码',
  '邮箱找回密码',
  '发送邮箱登录验证码',
  '下载提交答案题输入数据',
  '创建题目标签',
  '更新题目标签',
  '删除题目标签',
  '创建用户组',
  '重命名用户组',
  '删除用户组',
  '添加组成员',
  '移除组成员',
  '授予组管理员',
  '撤销组管理员',
  '授予组权限',
  '撤销组权限',
  '导出迁移数据',
  '导入迁移数据',
  '后台更新用户信息',
  '公开讨论',
  '隐藏讨论',
  '公开讨论回复',
  '隐藏讨论回复',
  '设置讨论协作者权限',
  'LLM 生成题目草稿',
  'LLM 保存标准程序',
  'LLM 创建题解草稿',
  'LLM 保存测试数据',
  'LLM 保存评测配置',
  '安全 - 触发限流',
  '安全 - 登录失败退避',
  '导出完整题目包',
  '导入完整题目包',
  '创建个人题目',
  '提交个人题目入库申请',
  '撤回个人题目入库申请',
  '通过个人题目入库申请',
  '驳回个人题目入库申请',
]


exports.recordEvent = (req, reason, detail, uid) => {
  const eventId = this.eventList.indexOf(reason);
  if (eventId === -1) {
    console.log('record Event error, unexpected reason: ' + reason);
    return;
  }
  db.query('INSERT INTO userAudit(uid,event,ip,iploc,time,browser,os,detail) values(?,?,?,?,?,?,?,?)', [
    req.session.uid || uid, eventId, req.session.ip, this.ip2loc(req.session.ip), new Date(),
    `${req.useragent.browser.name} ${req.useragent.browser.version}`, `${req.useragent.os.name} ${req.useragent.os.version}`, detail ? JSON.stringify(detail, null, 2) : null
  ]).catch((err) => console.log(err));
}
