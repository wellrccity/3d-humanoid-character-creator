// Persistent motion-bricks.cpp inference worker.
// Protocol (one request per stdin line): <id> <style> <speed> <mx> <mz> <frames> <seed>
// Response (one JSON per stdout line): {"id":..,"positions":[frames*34*3],...}
#include <motionbricks/motionbricks.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Quat { float x, y, z, w; };
static Quat mul(Quat a, Quat b) {
  return {a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y, a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
          a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w, a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z};
}
static void rotate(Quat q, const float v[3], float out[3]) {
  Quat r = mul(mul(q, {v[0], v[1], v[2], 0}), {-q.x, -q.y, -q.z, q.w});
  out[0] = r.x; out[1] = r.y; out[2] = r.z;
}

#define CHECK(call)                                                        \
  do {                                                                     \
    if ((call) != MB_OK) {                                                 \
      std::fprintf(stderr, "motionbricks error: %s\n", error);             \
      return false;                                                        \
    }                                                                      \
  } while (0)

static char error[512];
static mb_model *model = nullptr;
static std::vector<int> parents;
static std::vector<float> neutral;
static std::vector<std::string> names;
static std::map<std::string, mb_style *> styles;
static std::string styleDir;

static bool init(const std::string &bundle, unsigned threads) {
  mb_runtime_options *options = nullptr;
  CHECK(mb_runtime_options_create(&options, error, sizeof error));
  CHECK(mb_runtime_options_set_device(options, MB_DEVICE_CPU, error, sizeof error));
  CHECK(mb_runtime_options_set_threads(options, threads, error, sizeof error));
  CHECK(mb_model_load(bundle.c_str(), options, &model, error, sizeof error));
  mb_runtime_options_free(options);
  uint32_t count = 0;
  CHECK(mb_model_get_joint_count(model, &count, error, sizeof error));
  for (uint32_t j = 0; j < count; ++j) {
    const char *name = nullptr;
    int32_t parent = -1;
    float x, y, z;
    CHECK(mb_model_get_joint_name(model, j, &name, error, sizeof error));
    CHECK(mb_model_get_joint_parent(model, j, &parent, error, sizeof error));
    CHECK(mb_model_get_neutral_joint_position(model, j, &x, &y, &z, error, sizeof error));
    names.emplace_back(name);
    parents.push_back(parent);
    neutral.insert(neutral.end(), {x, y, z});
  }
  return true;
}

static bool plan(const std::string &id, const std::string &styleName, float speed, float mx, float mz,
                 unsigned wanted, unsigned long long seed) {
  if (!styles.count(styleName)) {
    mb_style *style = nullptr;
    CHECK(mb_style_load(model, (styleDir + "/" + styleName + ".mbstyle").c_str(), &style, error, sizeof error));
    styles[styleName] = style;
  }
  mb_style *style = styles[styleName];
  mb_agent *agent = nullptr;
  mb_command *command = nullptr;
  CHECK(mb_agent_create(model, &agent, error, sizeof error));
  CHECK(mb_agent_reset(agent, style, error, sizeof error));
  CHECK(mb_command_create(&command, error, sizeof error));
  CHECK(mb_command_set_style(command, style, error, sizeof error));
  CHECK(mb_command_set_movement_direction(command, mx, 0, mz, error, sizeof error));
  CHECK(mb_command_set_facing_direction(command, 0, 0, 1, error, sizeof error));
  CHECK(mb_command_set_target_speed(command, speed, error, sizeof error));

  std::vector<float> positions;
  unsigned produced = 0, plans = 0;
  const size_t joints = parents.size();
  while (produced < wanted && plans < 16) {
    CHECK(mb_command_set_seed(command, seed + plans, error, sizeof error));
    mb_motion *motion = nullptr;
    CHECK(mb_agent_plan(agent, command, &motion, error, sizeof error));
    ++plans;
    uint64_t frames = 0, rootValues = 0, rotationValues = 0;
    const float *roots = nullptr, *rotations = nullptr;
    CHECK(mb_motion_get_frame_count(motion, &frames, error, sizeof error));
    CHECK(mb_motion_get_root_translations(motion, &roots, &rootValues, error, sizeof error));
    CHECK(mb_motion_get_local_rotations_xyzw(motion, &rotations, &rotationValues, error, sizeof error));
    const unsigned take = std::min<unsigned>(static_cast<unsigned>(frames), 24);
    for (unsigned f = 0; f < take && produced < wanted; ++f, ++produced) {
      std::vector<Quat> global(joints);
      std::vector<float> world(joints * 3);
      for (size_t j = 0; j < joints; ++j) {
        const float *r = rotations + (f * joints + j) * 4;
        Quat local{r[0], r[1], r[2], r[3]};
        const int p = parents[j];
        if (p < 0) {
          global[j] = local;
          for (int k = 0; k < 3; ++k) world[j * 3 + k] = roots[f * 3 + k];
        } else {
          global[j] = mul(global[p], local);
          float offset[3], rotated[3];
          for (int k = 0; k < 3; ++k) offset[k] = neutral[j * 3 + k] - neutral[p * 3 + k];
          rotate(global[p], offset, rotated);
          for (int k = 0; k < 3; ++k) world[j * 3 + k] = world[p * 3 + k] + rotated[k];
        }
      }
      positions.insert(positions.end(), world.begin(), world.end());
    }
    CHECK(mb_agent_advance(agent, take, error, sizeof error));
    mb_motion_free(motion);
  }
  mb_command_free(command);
  mb_agent_free(agent);

  std::printf("{\"id\":\"%s\",\"fps\":30,\"frames\":%u,\"plans\":%u,\"joints\":[", id.c_str(), produced, plans);
  for (size_t j = 0; j < joints; ++j) std::printf("%s\"%s\"", j ? "," : "", names[j].c_str());
  std::printf("],\"positions\":[");
  for (size_t i = 0; i < positions.size(); ++i) std::printf("%s%.4f", i ? "," : "", positions[i]);
  std::printf("]}\n");
  std::fflush(stdout);
  return true;
}

int main(int argc, char **argv) {
  if (argc < 3) {
    std::fprintf(stderr, "usage: mb_worker <bundle-dir> <styles-dir> [threads]\n");
    return 2;
  }
  styleDir = argv[2];
  if (!init(argv[1], argc > 3 ? std::stoul(argv[3]) : 4)) return 1;
  std::string line;
  while (std::getline(std::cin, line)) {
    std::istringstream in(line);
    std::string id, style;
    float speed, mx, mz;
    unsigned frames;
    unsigned long long seed;
    if (!(in >> id >> style >> speed >> mx >> mz >> frames >> seed)) continue;
    if (!plan(id, style, speed, mx, mz, std::min(frames, 240u), seed)) {
      std::printf("{\"id\":\"%s\",\"error\":\"inference failed\"}\n", id.c_str());
      std::fflush(stdout);
    }
  }
  return 0;
}
